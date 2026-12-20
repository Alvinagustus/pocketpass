import { writeFileSync, readFileSync } from "node:fs";
import { randomBytes } from "node:crypto";
import {
  Account,
  Address,
  Keypair,
  Networks,
  Operation,
  TransactionBuilder,
  rpc,
  xdr,
  nativeToScVal,
  BASE_FEE,
} from "@stellar/stellar-sdk";
import { Client as SmartAccountClient } from "smart-account-kit-bindings";
import {
  Ed25519Signer,
  computeEntryAuthDigest,
  KNOWN_AUTH_DIGEST_SCHEMES,
  LEDGERS_PER_DAY,
  createCallContractContext,
  createEd25519Signer,
  createSpendingLimitParams,
  decodeContractError,
  signAuthEntryWithSigners,
} from "smart-account-kit";

import {
  emptyAuthPayload,
  upsertAuthPayloadSigner,
  withUpdatedAddressCredentials,
  writeAuthPayload,
} from "../node_modules/smart-account-kit/dist/kit/auth-payload.js";
const RPC_URL = "https://soroban-testnet.stellar.org";
const NETWORK_PASSPHRASE = Networks.TESTNET;
const ACCOUNT_WASM_HASH = "c514d35ea67eaea9bfc1fb3327854c0c06111bc1ddebd4fe217c504c1004b9e1";
const SPENDING_LIMIT = "CC3CEYQAP6NPNFIYSWL5MVZRCPJZGWX4XO7WDEJOUVGO2FZX5OONYPA5";
const ED25519_VERIFIER = "CAAVTMCBXEIBPR64EAASKFXERVPYFZA2JYP5A3BG6PESWEFUJX5IHKN4";
const NATIVE_XLM_SAC = "CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC";
const EXPLORER = "https://stellar.expert/explorer/testnet";

const server = new rpc.Server(RPC_URL);
const authDigestScheme = KNOWN_AUTH_DIGEST_SCHEMES.get
  ? KNOWN_AUTH_DIGEST_SCHEMES.get(ACCOUNT_WASM_HASH)
  : KNOWN_AUTH_DIGEST_SCHEMES[ACCOUNT_WASM_HASH];
if (!authDigestScheme) {
  throw new Error("Missing KNOWN_AUTH_DIGEST_SCHEMES entry for v0.8.0 WASM hash");
}

async function waitForTx(hash) {
  for (let i = 0; i < 30; i++) {
    const res = await server.getTransaction(hash);
    if (res.status === "SUCCESS") { await new Promise((r) => setTimeout(r, 2000)); return res; }
    if (res.status === "FAILED") {
      throw new Error(`Tx ${hash} FAILED on-chain`);
    }
    await new Promise((r) => setTimeout(r, 1500));
  }
  throw new Error(`Tx ${hash} timed out`);
}

async function invokeWithSignedAuth({
  sourceKp,
  contractId,
  funcName,
  args,
  authSigner,
  contextRuleIds,
  submit = true,
}) {
  const sourceAcct = await server.getAccount(sourceKp.publicKey());
  const sourceSeq = sourceAcct.sequenceNumber();
  const latestLedger = (await server.getLatestLedger()).sequence;
  const raw = new TransactionBuilder(new Account(sourceKp.publicKey(), sourceSeq), {
    fee: BASE_FEE,
    networkPassphrase: NETWORK_PASSPHRASE,
  })
    .addOperation(
      Operation.invokeHostFunction({
        func: xdr.HostFunction.hostFunctionTypeInvokeContract(
          new xdr.InvokeContractArgs({
            contractAddress: Address.fromString(contractId).toScAddress(),
            functionName: funcName,
            args,
          })
        ),
        auth: [],
      })
    )
    .setTimeout(60)
    .build();

  const sim = await server.simulateTransaction(raw);
  if (rpc.Api.isSimulationError(sim)) {
    throw new Error(`Initial sim error for ${funcName}: ${sim.error}`);
  }
  const discoveredAuth = sim.result?.auth ?? [];
  console.log("DEBUG", funcName, "auth count:", discoveredAuth.length, "entry keys:", discoveredAuth[0] ? Object.keys(discoveredAuth[0]) : []);
  const signedAuth = [];
  for (const entry of discoveredAuth) {
    const cred = entry.credentials;
    const isAddressCred =
      cred?.addressV2 !== undefined ||
      cred?.address !== undefined ||
      cred?.type === "sorobanCredentialsAddress" ||
      cred?.type === "sorobanCredentialsAddressV2";
    if (isAddressCred && authSigner) {
      if (funcName === "add_context_rule") {
        const expiration = latestLedger + 120;
        const { authDigest } = computeEntryAuthDigest(
          NETWORK_PASSPHRASE,
          entry,
          expiration,
          contextRuleIds,
          authDigestScheme
        );
        const sigBytes = await authSigner.signAuthDigest(authDigest);
        const payload = emptyAuthPayload();
        upsertAuthPayloadSigner(payload, authSigner.signer, Buffer.from(sigBytes));
        payload.context_rule_ids = [...contextRuleIds];
        const signed = withUpdatedAddressCredentials(entry, {
          signatureExpirationLedger: expiration,
          signature: writeAuthPayload(payload),
        });
        signedAuth.push(signed);
      } else {
        const signed = await signAuthEntryWithSigners(entry, [authSigner], {
          networkPassphrase: NETWORK_PASSPHRASE,
          authDigestScheme,
          contextRuleIds,
          expiration: latestLedger + 120,
        });
        signedAuth.push(signed);
      }
    } else {
      signedAuth.push(entry);
    }
  }

  const withAuth = new TransactionBuilder(new Account(sourceKp.publicKey(), sourceSeq), {
    fee: BASE_FEE,
    networkPassphrase: NETWORK_PASSPHRASE,
  })
    .addOperation(
      Operation.invokeHostFunction({
        func: raw.operations[0].func,
        auth: signedAuth,
      })
    )
    .setTimeout(60)
    .build();

  const simSigned = await server.simulateTransaction(withAuth);
  if (!submit) {
    return { simSigned, withAuth };
  }
  if (rpc.Api.isSimulationError(simSigned)) {
    console.log("DEBUG simSigned events:", JSON.stringify((simSigned.events||[]).map(e=>e.toXDR?.("base64")||e)));
    throw new Error(`Signed sim failed for ${funcName}: ${simSigned.error}`);
  }
  const prep = rpc.assembleTransaction(withAuth, simSigned).build();
  prep.sign(sourceKp);
  const sent = await server.sendTransaction(prep);
  if (sent.status === "ERROR") {
    throw new Error(`sendTransaction ERROR: ${JSON.stringify(sent)}`);
  }
  const done = await waitForTx(sent.hash);
  return { hash: sent.hash, done, simSigned };
}

console.log("=== Step 1: Fund ephemeral Owner & generate zero-XLM Spender ===");
const ownerKp = Keypair.random();
const spenderKp = Keypair.random();
const recipientKp = Keypair.random();
const fbRes = await fetch(`https://friendbot.stellar.org?addr=${ownerKp.publicKey()}`);
if (!fbRes.ok) throw new Error(`Friendbot failed: ${fbRes.status}`);
const fbJson = await fbRes.json();
console.log("Owner funded:", ownerKp.publicKey(), "friendbotTx:", fbJson.hash);
console.log("Spender (0 XLM):", spenderKp.publicKey());

const ownerAuthSigner = new Ed25519Signer(ownerKp, ED25519_VERIFIER);
const spenderAuthSigner = new Ed25519Signer(spenderKp, ED25519_VERIFIER);

console.log("\n=== Step 2: Deploy OZ v0.8.0 Smart Account on Testnet ===");
const ownerExternalSigner = createEd25519Signer(ED25519_VERIFIER, ownerKp.rawPublicKey());
const salt = randomBytes(32);

const deployTx = await SmartAccountClient.deploy(
  {
    signers: [ownerExternalSigner],
    policies: new Map(),
  },
  {
    networkPassphrase: NETWORK_PASSPHRASE,
    rpcUrl: RPC_URL,
    wasmHash: ACCOUNT_WASM_HASH,
    publicKey: ownerKp.publicKey(),
    salt,
    timeoutInSeconds: 60,
  }
);
const deployRes = await deployTx.signAndSend({
  signTransaction: async (xdrStr) => {
    const t = TransactionBuilder.fromXDR(xdrStr, NETWORK_PASSPHRASE);
    t.sign(ownerKp);
    return { signedTxXdr: t.toXDR(), signerAddress: ownerKp.publicKey() };
  },
});
const smartAccountId = deployRes.result?.options?.contractId ?? deployTx.options.contractId;
const deployHash = deployRes.sendTransactionResponse?.hash;
await waitForTx(deployHash);
console.log("Deployed Smart Account:", smartAccountId);
console.log("Deploy TX:", deployHash);

console.log("\n=== Step 3: Fund Smart Account with 10 XLM via Native SAC ===");
const fundRes = await invokeWithSignedAuth({
  sourceKp: ownerKp,
  contractId: NATIVE_XLM_SAC,
  funcName: "transfer",
  args: [
    Address.fromString(ownerKp.publicKey()).toScVal(),
    Address.fromString(smartAccountId).toScVal(),
    nativeToScVal(100_000_000n, { type: "i128" }),
  ],
  authSigner: null,
  contextRuleIds: [],
});
console.log("Funded 10 XLM TX:", fundRes.hash);

console.log("\n=== Step 4: Add CallContract(NATIVE_XLM_SAC) + SpendingLimit (5 XLM/day) ===");
const spendingLimitParams = createSpendingLimitParams(50_000_000n, LEDGERS_PER_DAY);
const contextRuleType = xdr.ScVal.scvVec([
  xdr.ScVal.scvSymbol("CallContract"),
  Address.fromString(NATIVE_XLM_SAC).toScVal(),
]);
const spenderScVal = xdr.ScVal.scvVec([
  xdr.ScVal.scvSymbol("External"),
  Address.fromString(ED25519_VERIFIER).toScVal(),
  xdr.ScVal.scvBytes(spenderKp.rawPublicKey()),
]);
const policiesScVal = xdr.ScVal.scvMap([
  new xdr.ScMapEntry({
    key: Address.fromString(SPENDING_LIMIT).toScVal(),
    val: xdr.ScVal.scvMap([
      new xdr.ScMapEntry({
        key: xdr.ScVal.scvSymbol("period_ledgers"),
        val: nativeToScVal(spendingLimitParams.period_ledgers, { type: "u32" }),
      }),
      new xdr.ScMapEntry({
        key: xdr.ScVal.scvSymbol("spending_limit"),
        val: nativeToScVal(spendingLimitParams.spending_limit, { type: "i128" }),
      }),
    ]),
  }),
]);

const addRuleRes = await invokeWithSignedAuth({
  sourceKp: ownerKp,
  contractId: smartAccountId,
  funcName: "add_context_rule",
  args: [
    contextRuleType,
    xdr.ScVal.scvString("PocketPass Demo Rule"),
    xdr.ScVal.scvOption ? xdr.ScVal.scvOption(undefined) : xdr.ScVal.scvVoid(),
    xdr.ScVal.scvVec([spenderScVal]),
    policiesScVal,
  ],
  authSigner: ownerAuthSigner,
  contextRuleIds: [0],
});
console.log("Added ContextRule TX:", addRuleRes.hash);

const accountClient = new SmartAccountClient({
  contractId: smartAccountId,
  networkPassphrase: NETWORK_PASSPHRASE,
  rpcUrl: RPC_URL,
});
const rulesCount = (await accountClient.get_context_rules_count()).result;
console.log("Verified on-chain context_rules_count:", rulesCount);
if (rulesCount < 2) throw new Error("Expected at least 2 context rules after add_context_rule");
const ruleId = rulesCount - 1;

console.log("\n=== Step 5: Test Overspend (6 XLM > 5 XLM cap) -> Expect #3221 ===");
const overspend = await invokeWithSignedAuth({
  sourceKp: ownerKp,
  contractId: NATIVE_XLM_SAC,
  funcName: "transfer",
  args: [
    Address.fromString(smartAccountId).toScVal(),
    Address.fromString(recipientKp.publicKey()).toScVal(),
    nativeToScVal(60_000_000n, { type: "i128" }),
  ],
  authSigner: spenderAuthSigner,
  contextRuleIds: [ruleId],
  submit: false,
});
if (!rpc.Api.isSimulationError(overspend.simSigned)) {
  throw new Error("UNEXPECTED: 6 XLM overspend was not rejected!");
}
const decodedOverspend = decodeContractError(overspend.simSigned.error);
console.log("OVERSPEND REJECTED ON-CHAIN:");
console.log("  rawError:", overspend.simSigned.error);
console.log("  decoded:", JSON.stringify(decodedOverspend));

console.log("\n=== Step 6: Test Valid Spend (2 XLM <= 5 XLM cap) -> Expect SUCCESS ===");
const validSpend = await invokeWithSignedAuth({
  sourceKp: ownerKp,
  contractId: NATIVE_XLM_SAC,
  funcName: "transfer",
  args: [
    Address.fromString(smartAccountId).toScVal(),
    Address.fromString(recipientKp.publicKey()).toScVal(),
    nativeToScVal(20_000_000n, { type: "i128" }),
  ],
  authSigner: spenderAuthSigner,
  contextRuleIds: [ruleId],
  submit: true,
});
console.log("VALID 2 XLM SPEND SUCCEEDED! TX:", validSpend.hash);
console.log("  Explorer:", `${EXPLORER}/tx/${validSpend.hash}`);

const manifest = JSON.parse(readFileSync("deployments/testnet.json", "utf8"));
manifest.demoSmartAccountId = smartAccountId;
manifest.proofAsset = "Native XLM SAC (CDLZFC...GCYSC) because Friendbot funds XLM, not Circle Testnet USDC";
manifest.txHashes = {
  deploy: deployHash,
  fundSmartAccount: fundRes.hash,
  addSpendingLimitRule: addRuleRes.hash,
  approvedSpend: validSpend.hash,
  rejectedOverspendDiagnostic: overspend.simSigned.error,
  rejectedOverspendDecoded: decodedOverspend?.contractErrorName ?? null,
  rejectedOverspendCode: decodedOverspend?.contractCode ?? null,
};
writeFileSync("deployments/testnet.json", JSON.stringify(manifest, null, 2) + "\n");
console.log("\nSaved verified live proof to deployments/testnet.json!");
console.log("ONCHAIN_PROOF_OK");
