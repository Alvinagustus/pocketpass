import {
  Account,
  Address,
  BASE_FEE,
  Keypair,
  Operation,
  TransactionBuilder,
  nativeToScVal,
  rpc,
  scValToNative,
  xdr,
} from "@stellar/stellar-sdk";
import {
  Ed25519Signer,
  KNOWN_AUTH_DIGEST_SCHEMES,
  computeEntryAuthDigest,
  createSpendingLimitParams,
  signerToScVal,
} from "smart-account-kit";
import { STELLAR_CONFIG, getAssetConfig, type AssetCode } from "./stellar-config";
import { signAuthDigestWithPasskey } from "./webauthn-p256";

export type LocalSignerConfig =
  | { signerType: "webauthn"; publicKeyHex: string; credentialId: string }
  | { signerType: "ed25519"; secret: string };

function buildContractSignerObj(config: LocalSignerConfig): Parameters<typeof signerToScVal>[0] {
  if (config.signerType === "webauthn") {
    const pubBytes = hexToUint8(config.publicKeyHex);
    const credBytes = base64UrlToUint8(config.credentialId);
    const keyData = new Uint8Array(pubBytes.length + credBytes.length);
    keyData.set(pubBytes, 0);
    keyData.set(credBytes, pubBytes.length);
    return {
      tag: "External",
      values: [STELLAR_CONFIG.contracts.webauthnVerifier, keyData],
    };
  }
  const kp = Keypair.fromSecret(config.secret);
  return {
    tag: "External",
    values: [STELLAR_CONFIG.contracts.ed25519Verifier, kp.rawPublicKey()],
  };
}

async function signAuthEntriesWithLocalSigner(input: {
  authEntries: xdr.SorobanAuthorizationEntry[];
  latestLedger: number;
  contextRuleIds: number[];
  signerConfig: LocalSignerConfig;
}): Promise<xdr.SorobanAuthorizationEntry[]> {
  const authDigestScheme = getAuthDigestScheme();
  const expiration = input.latestLedger + 120;
  const contractSigner = buildContractSignerObj(input.signerConfig);
  const ed25519Signer =
    input.signerConfig.signerType === "ed25519"
      ? new Ed25519Signer(
          Keypair.fromSecret(input.signerConfig.secret),
          STELLAR_CONFIG.contracts.ed25519Verifier
        )
      : null;

  const signedAuth: xdr.SorobanAuthorizationEntry[] = [];
  for (const entry of input.authEntries) {
    if (isAddressAuthEntry(entry)) {
      const { authDigest } = computeEntryAuthDigest(
        STELLAR_CONFIG.networkPassphrase,
        entry,
        expiration,
        input.contextRuleIds,
        authDigestScheme as never
      );
      const sigBytes =
        input.signerConfig.signerType === "webauthn"
          ? await signAuthDigestWithPasskey({
              authDigest,
              credentialId: input.signerConfig.credentialId,
            })
          : await ed25519Signer!.signAuthDigest(authDigest);
      const payload = buildAuthPayloadScVal(
        input.contextRuleIds,
        contractSigner,
        sigBytes
      );
      signedAuth.push(updateAddressCredentials(entry, expiration, payload));
    } else {
      signedAuth.push(entry);
    }
  }
  return signedAuth;
}

const SIM_SOURCE_PUBLIC_KEY = "GBLUQI3AOWNPAO5QTALPCN353A5WR24YEBRMHDHG2N4LHZBIDC2DEXY2";

function hexToUint8(hex: string): Uint8Array {
  const clean = hex.replace(/^0x/i, "").trim();
  if (clean.length % 2 !== 0 || !/^[0-9a-fA-F]+$/.test(clean)) {
    throw new Error("Invalid hex public key.");
  }
  const out = new Uint8Array(clean.length / 2);
  for (let i = 0; i < clean.length; i += 2) {
    out[i / 2] = parseInt(clean.slice(i, i + 2), 16);
  }
  return out;
}

function base64UrlToUint8(input: string): Uint8Array {
  const normalized = input.replace(/-/g, "+").replace(/_/g, "/");
  const padded = normalized + "=".repeat((4 - (normalized.length % 4)) % 4);
  const binary = atob(padded);
  const out = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    out[i] = binary.charCodeAt(i);
  }
  return out;
}

function getAuthDigestScheme() {
  const schemeMap = KNOWN_AUTH_DIGEST_SCHEMES as unknown as
    | Map<string, string>
    | Record<string, string>;
  const scheme =
    typeof schemeMap.get === "function"
      ? schemeMap.get(STELLAR_CONFIG.accountWasmHash)
      : (schemeMap as Record<string, string>)[STELLAR_CONFIG.accountWasmHash];
  if (!scheme) {
    throw new Error("Missing auth digest scheme for OZ v0.8.0 WASM hash.");
  }
  return scheme;
}

function buildAuthPayloadScVal(
  contextRuleIds: number[],
  signer: Parameters<typeof signerToScVal>[0],
  signatureBytes: Uint8Array
): xdr.ScVal {
  return xdr.ScVal.scvMap([
    new xdr.ScMapEntry({
      key: xdr.ScVal.scvSymbol("context_rule_ids"),
      val: xdr.ScVal.scvVec(contextRuleIds.map((id) => xdr.ScVal.scvU32(id))),
    }),
    new xdr.ScMapEntry({
      key: xdr.ScVal.scvSymbol("signers"),
      val: xdr.ScVal.scvMap([
        new xdr.ScMapEntry({
          key: signerToScVal(signer),
          val: xdr.ScVal.scvBytes(signatureBytes),
        }),
      ]),
    }),
  ]);
}

function updateAddressCredentials(
  entry: xdr.SorobanAuthorizationEntry,
  signatureExpirationLedger: number,
  signature: xdr.ScVal
): xdr.SorobanAuthorizationEntry {
  const cloned = xdr.SorobanAuthorizationEntry.fromXDR(entry.toXDR("base64"), "base64");
  const creds = cloned.credentials as unknown as {
    type?: string;
    addressV2?: { signatureExpirationLedger: number; signature: xdr.ScVal };
    address?: { signatureExpirationLedger: number; signature: xdr.ScVal };
  };
  const targetAddr = creds.addressV2 ?? creds.address;
  if (targetAddr) {
    targetAddr.signatureExpirationLedger = signatureExpirationLedger;
    targetAddr.signature = signature;
  }
  return cloned;
}

function isAddressAuthEntry(entry: xdr.SorobanAuthorizationEntry): boolean {
  const creds = entry.credentials as unknown as {
    type?: string;
    addressV2?: unknown;
    address?: unknown;
  };
  return (
    creds?.addressV2 !== undefined ||
    creds?.address !== undefined ||
    creds?.type === "sorobanCredentialsAddress" ||
    creds?.type === "sorobanCredentialsAddressV2"
  );
}

function buildExternalSignerScVal(
  signerType: "webauthn" | "ed25519",
  publicKeyHex: string,
  credentialId?: string
): xdr.ScVal {
  const pubBytes = hexToUint8(publicKeyHex);
  if (signerType === "webauthn") {
    if (!credentialId) {
      throw new Error("WebAuthn signer requires a credentialId.");
    }
    const credBytes = base64UrlToUint8(credentialId);
    const keyData = new Uint8Array(pubBytes.length + credBytes.length);
    keyData.set(pubBytes, 0);
    keyData.set(credBytes, pubBytes.length);
    return xdr.ScVal.scvVec([
      xdr.ScVal.scvSymbol("External"),
      Address.fromString(STELLAR_CONFIG.contracts.webauthnVerifier).toScVal(),
      xdr.ScVal.scvBytes(keyData),
    ]);
  }
  return xdr.ScVal.scvVec([
    xdr.ScVal.scvSymbol("External"),
    Address.fromString(STELLAR_CONFIG.contracts.ed25519Verifier).toScVal(),
    xdr.ScVal.scvBytes(pubBytes),
  ]);
}

async function simulateAuthEntries(
  contractId: string,
  functionName: string,
  args: xdr.ScVal[]
) {
  const server = new rpc.Server(STELLAR_CONFIG.rpcUrl);
  const latestLedger = (await server.getLatestLedger()).sequence;
  const func = xdr.HostFunction.hostFunctionTypeInvokeContract(
    new xdr.InvokeContractArgs({
      contractAddress: Address.fromString(contractId).toScAddress(),
      functionName,
      args,
    })
  );
  const rawTx = new TransactionBuilder(new Account(SIM_SOURCE_PUBLIC_KEY, "1"), {
    fee: BASE_FEE,
    networkPassphrase: STELLAR_CONFIG.networkPassphrase,
  })
    .addOperation(Operation.invokeHostFunction({ func, auth: [] }))
    .setTimeout(60)
    .build();

  const sim = await server.simulateTransaction(rawTx);
  if (rpc.Api.isSimulationError(sim)) {
    throw new Error(`Simulation failed for ${functionName}: ${sim.error}`);
  }
  return {
    func,
    latestLedger,
    authEntries: sim.result?.auth ?? [],
  };
}

export interface SponsorResult {
  success: boolean;
  rejectedOnChain?: boolean;
  hash?: string;
  ledger?: number | null;
  returnValueXdr?: string | null;
  rawError?: string;
  error?: string;
  decodedError?: unknown;
}

async function submitToSponsor(
  func: xdr.HostFunction,
  signedAuth: xdr.SorobanAuthorizationEntry[]
): Promise<SponsorResult> {
  const res = await fetch("/api/tx/sponsor", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      funcXdr: func.toXDR("base64"),
      authXdrs: signedAuth.map((e) => e.toXDR("base64")),
    }),
  });
  const data = (await res.json()) as SponsorResult;
  return data;
}

/**
 * Owner-signed on-chain add_context_rule(CallContract(assetSac), SpendingLimit).
 * Signs directly in the browser with the Owner's Ed25519 secret.
 */
export async function executeOwnerAddRule(input: {
  vaultContractId: string;
  ownerSecret?: string;
  ownerSigner?: LocalSignerConfig;
  asset: AssetCode;
  label: string;
  dailyCap: number;
  spenderSignerType: "webauthn" | "ed25519";
  spenderPublicKeyHex: string;
  spenderCredentialId?: string;
  policyContractId?: string;
  validUntilLedgersFromNow?: number;
}): Promise<SponsorResult & { contextRuleId?: number; policyContractId: string; validUntilLedger?: number }> {
  const signerConfig: LocalSignerConfig =
    input.ownerSigner ??
    (() => {
      if (!input.ownerSecret) throw new Error("Missing owner signer credentials.");
      return { signerType: "ed25519", secret: input.ownerSecret };
    })();
  const policyContractId =
    input.policyContractId ?? STELLAR_CONFIG.contracts.pausableSpendingLimit;
  const assetCfg = getAssetConfig(input.asset);
  const capStroops = BigInt(Math.round(input.dailyCap * 10_000_000));
  const slParams = createSpendingLimitParams(
    capStroops,
    STELLAR_CONFIG.defaults.ledgersPerDay
  );

  const contextRuleType = xdr.ScVal.scvVec([
    xdr.ScVal.scvSymbol("CallContract"),
    Address.fromString(assetCfg.sac).toScVal(),
  ]);
  const spenderScVal = buildExternalSignerScVal(
    input.spenderSignerType,
    input.spenderPublicKeyHex,
    input.spenderCredentialId
  );
  const policiesScVal = xdr.ScVal.scvMap([
    new xdr.ScMapEntry({
      key: Address.fromString(policyContractId).toScVal(),
      val: xdr.ScVal.scvMap([
        new xdr.ScMapEntry({
          key: xdr.ScVal.scvSymbol("period_ledgers"),
          val: nativeToScVal(slParams.period_ledgers, { type: "u32" }),
        }),
        new xdr.ScMapEntry({
          key: xdr.ScVal.scvSymbol("spending_limit"),
          val: nativeToScVal(slParams.spending_limit, { type: "i128" }),
        }),
      ]),
    }),
  ]);

  const ruleName = input.label.trim().slice(0, STELLAR_CONFIG.defaults.maxRuleNameLength);
  let validUntilLedger: number | undefined;
  let validUntilScVal: xdr.ScVal = xdr.ScVal.scvVoid();
  if (input.validUntilLedgersFromNow && input.validUntilLedgersFromNow > 0) {
    const server = new rpc.Server(STELLAR_CONFIG.rpcUrl);
    const currentSeq = (await server.getLatestLedger()).sequence;
    validUntilLedger = currentSeq + Math.floor(input.validUntilLedgersFromNow);
    validUntilScVal = nativeToScVal(validUntilLedger, { type: "u32" });
  }
  const { func, latestLedger, authEntries } = await simulateAuthEntries(
    input.vaultContractId,
    "add_context_rule",
    [
      contextRuleType,
      xdr.ScVal.scvString(ruleName),
      validUntilScVal,
      xdr.ScVal.scvVec([spenderScVal]),
      policiesScVal,
    ]
  );

  const signedAuth = await signAuthEntriesWithLocalSigner({
    authEntries,
    latestLedger,
    contextRuleIds: [0],
    signerConfig,
  });

  const sponsored = await submitToSponsor(func, signedAuth);
  let contextRuleId: number | undefined;
  if (sponsored.success && sponsored.returnValueXdr) {
    try {
      const decoded = scValToNative(
        xdr.ScVal.fromXDR(sponsored.returnValueXdr, "base64")
      ) as { id?: number } | number;
      if (typeof decoded === "number") {
        contextRuleId = decoded;
      } else if (decoded && typeof decoded.id === "number") {
        contextRuleId = decoded.id;
      }
    } catch {
      // Caller can fallback to reading context_rules_count - 1
    }
  }
  return { ...sponsored, contextRuleId, policyContractId, validUntilLedger };
}

/**
 * Owner-signed on-chain pause(contextRuleId, vaultContractId) on PausableSpendingLimit.
 * Preserves the rule and its rolling-window spent history.
 */
export async function executeOwnerPauseRule(input: {
  vaultContractId: string;
  ownerSecret?: string;
  ownerSigner?: LocalSignerConfig;
  contextRuleId: number;
  policyContractId?: string;
}): Promise<SponsorResult> {
  const signerConfig: LocalSignerConfig =
    input.ownerSigner ??
    (() => {
      if (!input.ownerSecret) throw new Error("Missing owner signer credentials.");
      return { signerType: "ed25519", secret: input.ownerSecret };
    })();
  const policyContractId =
    input.policyContractId ?? STELLAR_CONFIG.contracts.pausableSpendingLimit;

  const { func, latestLedger, authEntries } = await simulateAuthEntries(
    policyContractId,
    "pause",
    [
      nativeToScVal(input.contextRuleId, { type: "u32" }),
      Address.fromString(input.vaultContractId).toScVal(),
    ]
  );

  const signedAuth = await signAuthEntriesWithLocalSigner({
    authEntries,
    latestLedger,
    contextRuleIds: [0],
    signerConfig,
  });

  return submitToSponsor(func, signedAuth);
}

/**
 * Owner-signed on-chain unpause(contextRuleId, vaultContractId) on PausableSpendingLimit.
 * Resumes spending while keeping prior spent amount intact.
 */
export async function executeOwnerUnpauseRule(input: {
  vaultContractId: string;
  ownerSecret?: string;
  ownerSigner?: LocalSignerConfig;
  contextRuleId: number;
  policyContractId?: string;
}): Promise<SponsorResult> {
  const signerConfig: LocalSignerConfig =
    input.ownerSigner ??
    (() => {
      if (!input.ownerSecret) throw new Error("Missing owner signer credentials.");
      return { signerType: "ed25519", secret: input.ownerSecret };
    })();
  const policyContractId =
    input.policyContractId ?? STELLAR_CONFIG.contracts.pausableSpendingLimit;

  const { func, latestLedger, authEntries } = await simulateAuthEntries(
    policyContractId,
    "unpause",
    [
      nativeToScVal(input.contextRuleId, { type: "u32" }),
      Address.fromString(input.vaultContractId).toScVal(),
    ]
  );

  const signedAuth = await signAuthEntriesWithLocalSigner({
    authEntries,
    latestLedger,
    contextRuleIds: [0],
    signerConfig,
  });

  return submitToSponsor(func, signedAuth);
}

/**
 * Owner-signed on-chain set_spending_limit on PausableSpendingLimit.
 * Updates the daily cap in place without deleting the rule or resetting spent history.
 */
export async function executeOwnerSetSpendingLimit(input: {
  vaultContractId: string;
  ownerSecret?: string;
  ownerSigner?: LocalSignerConfig;
  contextRuleId: number;
  newDailyCap: number;
  policyContractId?: string;
}): Promise<SponsorResult> {
  const signerConfig: LocalSignerConfig =
    input.ownerSigner ??
    (() => {
      if (!input.ownerSecret) throw new Error("Missing owner signer credentials.");
      return { signerType: "ed25519", secret: input.ownerSecret };
    })();
  const policyContractId =
    input.policyContractId ?? STELLAR_CONFIG.contracts.pausableSpendingLimit;
  const newCapStroops = BigInt(Math.round(input.newDailyCap * 10_000_000));

  // Fetch exact live ContextRule ScVal from the Smart Account
  const server = new rpc.Server(STELLAR_CONFIG.rpcUrl);
  const getRuleTx = new TransactionBuilder(new Account(SIM_SOURCE_PUBLIC_KEY, "1"), {
    fee: BASE_FEE,
    networkPassphrase: STELLAR_CONFIG.networkPassphrase,
  })
    .addOperation(
      Operation.invokeHostFunction({
        func: xdr.HostFunction.hostFunctionTypeInvokeContract(
          new xdr.InvokeContractArgs({
            contractAddress: Address.fromString(input.vaultContractId).toScAddress(),
            functionName: "get_context_rule",
            args: [nativeToScVal(input.contextRuleId, { type: "u32" })],
          })
        ),
        auth: [],
      })
    )
    .setTimeout(30)
    .build();
  const ruleSim = await server.simulateTransaction(getRuleTx);
  if (rpc.Api.isSimulationError(ruleSim) || !ruleSim.result?.retval) {
    return {
      success: false,
      error: "Could not read the active context rule from Stellar Testnet.",
    };
  }
  const contextRuleScVal = ruleSim.result.retval;

  const { func, latestLedger, authEntries } = await simulateAuthEntries(
    policyContractId,
    "set_spending_limit",
    [
      nativeToScVal(newCapStroops, { type: "i128" }),
      contextRuleScVal,
      Address.fromString(input.vaultContractId).toScVal(),
    ]
  );

  const signedAuth = await signAuthEntriesWithLocalSigner({
    authEntries,
    latestLedger,
    contextRuleIds: [0],
    signerConfig,
  });

  return submitToSponsor(func, signedAuth);
}

/**
 * Owner-signed on-chain set_max_per_tx on PausableSpendingLimit v2.
 * Setting maxPerTx to 0 clears the per-transaction cap.
 */
export async function executeOwnerSetMaxPerTx(input: {
  vaultContractId: string;
  ownerSecret?: string;
  ownerSigner?: LocalSignerConfig;
  contextRuleId: number;
  maxPerTx: number;
  policyContractId?: string;
}): Promise<SponsorResult> {
  const signerConfig: LocalSignerConfig =
    input.ownerSigner ??
    (() => {
      if (!input.ownerSecret) throw new Error("Missing owner signer credentials.");
      return { signerType: "ed25519", secret: input.ownerSecret };
    })();
  const policyContractId =
    input.policyContractId ?? STELLAR_CONFIG.contracts.pausableSpendingLimit;
  const maxPerTxStroops = BigInt(Math.round(input.maxPerTx * 10_000_000));

  const { func, latestLedger, authEntries } = await simulateAuthEntries(
    policyContractId,
    "set_max_per_tx",
    [
      nativeToScVal(input.contextRuleId, { type: "u32" }),
      nativeToScVal(maxPerTxStroops, { type: "i128" }),
      Address.fromString(input.vaultContractId).toScVal(),
    ]
  );

  const signedAuth = await signAuthEntriesWithLocalSigner({
    authEntries,
    latestLedger,
    contextRuleIds: [0],
    signerConfig,
  });

  return submitToSponsor(func, signedAuth);
}

/**
 * Owner-signed on-chain set_allowed_recipients on PausableSpendingLimit v2.
 * Passing an empty array clears the merchant allowlist.
 */
export async function executeOwnerSetAllowedRecipients(input: {
  vaultContractId: string;
  ownerSecret?: string;
  ownerSigner?: LocalSignerConfig;
  contextRuleId: number;
  recipients: string[];
  policyContractId?: string;
}): Promise<SponsorResult> {
  const signerConfig: LocalSignerConfig =
    input.ownerSigner ??
    (() => {
      if (!input.ownerSecret) throw new Error("Missing owner signer credentials.");
      return { signerType: "ed25519", secret: input.ownerSecret };
    })();
  const policyContractId =
    input.policyContractId ?? STELLAR_CONFIG.contracts.pausableSpendingLimit;

  const { func, latestLedger, authEntries } = await simulateAuthEntries(
    policyContractId,
    "set_allowed_recipients",
    [
      nativeToScVal(input.contextRuleId, { type: "u32" }),
      xdr.ScVal.scvVec(input.recipients.map((addr) => Address.fromString(addr).toScVal())),
      Address.fromString(input.vaultContractId).toScVal(),
    ]
  );

  const signedAuth = await signAuthEntriesWithLocalSigner({
    authEntries,
    latestLedger,
    contextRuleIds: [0],
    signerConfig,
  });

  return submitToSponsor(func, signedAuth);
}

/**
 * Tops up a specific pass via its Protocol 30 CAP-84 W... muxed contract address.
 */
export async function topUpPassViaMuxedAddress(input: {
  senderSecret: string;
  muxedPassAddress: string;
  amountXlm: number;
}): Promise<{ success: boolean; hash?: string; error?: string }> {
  const senderKp = Keypair.fromSecret(input.senderSecret);
  const server = new rpc.Server(STELLAR_CONFIG.rpcUrl);
  const senderAcct = await server.getAccount(senderKp.publicKey());
  const amountStroops = BigInt(Math.round(input.amountXlm * 10_000_000));

  const tx = new TransactionBuilder(
    new Account(senderKp.publicKey(), senderAcct.sequenceNumber()),
    {
      fee: BASE_FEE,
      networkPassphrase: STELLAR_CONFIG.networkPassphrase,
    }
  )
    .addOperation(
      Operation.invokeHostFunction({
        func: xdr.HostFunction.hostFunctionTypeInvokeContract(
          new xdr.InvokeContractArgs({
            contractAddress: Address.fromString(
              STELLAR_CONFIG.contracts.nativeXlmSac
            ).toScAddress(),
            functionName: "transfer",
            args: [
              Address.fromString(senderKp.publicKey()).toScVal(),
              Address.fromString(input.muxedPassAddress).toScVal(),
              nativeToScVal(amountStroops, { type: "i128" }),
            ],
          })
        ),
        auth: [],
      })
    )
    .setTimeout(60)
    .build();

  const sim = await server.simulateTransaction(tx);
  if (rpc.Api.isSimulationError(sim)) {
    return { success: false, error: `CAP-84 top-up simulation failed: ${sim.error}` };
  }
  const prepared = rpc.assembleTransaction(tx, sim).build();
  prepared.sign(senderKp);
  const sent = await server.sendTransaction(prepared);
  if (sent.status !== "PENDING") {
    return { success: false, error: `Unexpected top-up status: ${sent.status}` };
  }

  for (let i = 0; i < 30; i++) {
    const status = await server.getTransaction(sent.hash);
    if (status.status === "SUCCESS") return { success: true, hash: sent.hash };
    if (status.status === "FAILED") {
      return { success: false, error: "CAP-84 top-up transaction failed on-chain." };
    }
    await new Promise((r) => setTimeout(r, 1500));
  }
  return { success: false, error: "CAP-84 top-up transaction timed out." };
}

/**
 * Owner-signed on-chain remove_context_rule(contextRuleId) to Freeze/Revoke a pass.
 */
export async function executeOwnerRemoveRule(input: {
  vaultContractId: string;
  ownerSecret?: string;
  ownerSigner?: LocalSignerConfig;
  contextRuleId: number;
}): Promise<SponsorResult> {
  const signerConfig: LocalSignerConfig =
    input.ownerSigner ??
    (() => {
      if (!input.ownerSecret) throw new Error("Missing owner signer credentials.");
      return { signerType: "ed25519", secret: input.ownerSecret };
    })();

  const { func, latestLedger, authEntries } = await simulateAuthEntries(
    input.vaultContractId,
    "remove_context_rule",
    [nativeToScVal(input.contextRuleId, { type: "u32" })]
  );

  const signedAuth = await signAuthEntriesWithLocalSigner({
    authEntries,
    latestLedger,
    contextRuleIds: [0],
    signerConfig,
  });

  return submitToSponsor(func, signedAuth);
}

/**
 * Spender-signed on-chain asset transfer (XLM or USDC SAC) governed by SpendingLimit.
 * Supports hardware WebAuthn Passkeys (P-256) and Ed25519 fallback.
 */
export async function executeSpenderTransfer(input: {
  vaultContractId: string;
  contextRuleId: number;
  asset: AssetCode;
  destination: string;
  amount: number;
  spenderSecret?: string;
  spenderSigner?: LocalSignerConfig;
}): Promise<SponsorResult> {
  const signerConfig: LocalSignerConfig =
    input.spenderSigner ??
    (() => {
      if (!input.spenderSecret) throw new Error("Missing spender signer credentials.");
      return { signerType: "ed25519", secret: input.spenderSecret };
    })();
  const assetCfg = getAssetConfig(input.asset);
  const amountStroops = BigInt(Math.round(input.amount * 10_000_000));

  const { func, latestLedger, authEntries } = await simulateAuthEntries(
    assetCfg.sac,
    "transfer",
    [
      Address.fromString(input.vaultContractId).toScVal(),
      Address.fromString(input.destination).toScVal(),
      nativeToScVal(amountStroops, { type: "i128" }),
    ]
  );

  const signedAuth = await signAuthEntriesWithLocalSigner({
    authEntries,
    latestLedger,
    contextRuleIds: [input.contextRuleId],
    signerConfig,
  });

  return submitToSponsor(func, signedAuth);
}

/**
 * Self-funds an Owner Vault from the Owner's own G... Testnet account using SDF Friendbot.
 * Drains ZERO XLM from the app's sponsor account.
 */
export async function fundVaultFromOwnerFriendbot(input: {
  ownerSecret: string;
  vaultContractId: string;
  amountXlm: number;
}): Promise<{ success: boolean; hash?: string; error?: string }> {
  const ownerKp = Keypair.fromSecret(input.ownerSecret);
  const server = new rpc.Server(STELLAR_CONFIG.rpcUrl);

  // Ensure the Owner's G... account exists & is funded via SDF Friendbot
  let ownerAcct;
  try {
    ownerAcct = await server.getAccount(ownerKp.publicKey());
  } catch {
    const fbRes = await fetch("/api/faucet", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ address: ownerKp.publicKey() }),
    });
    if (!fbRes.ok) {
      const fbErr = (await fbRes.json().catch(() => ({}))) as { error?: string };
      return {
        success: false,
        error: fbErr.error ?? "Friendbot could not fund your Testnet wallet.",
      };
    }
    ownerAcct = await server.getAccount(ownerKp.publicKey());
  }

  const amountStroops = BigInt(Math.round(input.amountXlm * 10_000_000));
  const tx = new TransactionBuilder(
    new Account(ownerKp.publicKey(), ownerAcct.sequenceNumber()),
    {
      fee: BASE_FEE,
      networkPassphrase: STELLAR_CONFIG.networkPassphrase,
    }
  )
    .addOperation(
      Operation.invokeHostFunction({
        func: xdr.HostFunction.hostFunctionTypeInvokeContract(
          new xdr.InvokeContractArgs({
            contractAddress: Address.fromString(
              STELLAR_CONFIG.contracts.nativeXlmSac
            ).toScAddress(),
            functionName: "transfer",
            args: [
              Address.fromString(ownerKp.publicKey()).toScVal(),
              Address.fromString(input.vaultContractId).toScVal(),
              nativeToScVal(amountStroops, { type: "i128" }),
            ],
          })
        ),
        auth: [],
      })
    )
    .setTimeout(60)
    .build();

  const sim = await server.simulateTransaction(tx);
  if (rpc.Api.isSimulationError(sim)) {
    return { success: false, error: `Funding simulation failed: ${sim.error}` };
  }
  const prepared = rpc.assembleTransaction(tx, sim).build();
  prepared.sign(ownerKp);
  const sent = await server.sendTransaction(prepared);
  if (sent.status !== "PENDING") {
    return { success: false, error: `Unexpected funding status: ${sent.status}` };
  }

  for (let i = 0; i < 30; i++) {
    const status = await server.getTransaction(sent.hash);
    if (status.status === "SUCCESS") return { success: true, hash: sent.hash };
    if (status.status === "FAILED") {
      return { success: false, error: "Funding transaction failed on-chain." };
    }
    await new Promise((r) => setTimeout(r, 1500));
  }
  return { success: false, error: "Funding transaction timed out." };
}
