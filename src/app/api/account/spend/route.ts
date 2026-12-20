import { NextRequest, NextResponse } from "next/server";
import {
  Account,
  Address,
  BASE_FEE,
  Keypair,
  Operation,
  TransactionBuilder,
  nativeToScVal,
  rpc,
  xdr,
} from "@stellar/stellar-sdk";
import {
  Ed25519Signer,
  KNOWN_AUTH_DIGEST_SCHEMES,
  signAuthEntryWithSigners,
} from "smart-account-kit";
import { z } from "zod";
import {
  decodePolicyErrorFromEvents,
  isValidStellarDestination,
  usdcToStroops,
} from "@/lib/policies";
import { STELLAR_CONFIG, getExplorerTxUrl } from "@/lib/stellar-config";
import testnetManifest from "../../../../../deployments/testnet.json";

const NATIVE_XLM_SAC = "CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC";
const RULE_ID = 1;

const SpendBodySchema = z.object({
  destination: z.string().trim().min(1),
  amountXlm: z.number().finite().min(0.1).max(20),
});

async function waitForTxConfirmation(server: rpc.Server, hash: string) {
  for (let i = 0; i < 30; i++) {
    const res = await server.getTransaction(hash);
    if (res.status === "SUCCESS") return res;
    if (res.status === "FAILED") {
      throw new Error(`On-chain transaction ${hash} failed.`);
    }
    await new Promise((resolve) => setTimeout(resolve, 1200));
  }
  throw new Error(`Timed out waiting for transaction ${hash}.`);
}

export async function POST(request: NextRequest) {
  const sponsorSecret = process.env.TESTNET_DEMO_SPONSOR_SECRET;
  const spenderSecret = process.env.TESTNET_DEMO_SPENDER_SECRET;
  const smartAccountId = testnetManifest.demoSmartAccountId;

  if (!sponsorSecret || !spenderSecret || !smartAccountId) {
    return NextResponse.json(
      {
        success: false,
        error:
          "Live demo secrets (TESTNET_DEMO_SPONSOR_SECRET / TESTNET_DEMO_SPENDER_SECRET) are not configured on the server.",
      },
      { status: 503 }
    );
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json(
      { success: false, error: "Invalid JSON body." },
      { status: 400 }
    );
  }

  const parsed = SpendBodySchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { success: false, error: parsed.error.issues[0]?.message ?? "Invalid spend request." },
      { status: 400 }
    );
  }
  if (!isValidStellarDestination(parsed.data.destination)) {
    return NextResponse.json(
      { success: false, error: "Destination must be a valid Stellar G... or C... address." },
      { status: 400 }
    );
  }

  const scheme = KNOWN_AUTH_DIGEST_SCHEMES[STELLAR_CONFIG.accountWasmHash];
  if (!scheme) {
    return NextResponse.json(
      { success: false, error: "Unknown auth digest scheme for account WASM hash." },
      { status: 500 }
    );
  }

  try {
    const server = new rpc.Server(STELLAR_CONFIG.rpcUrl);
    const sponsorKp = Keypair.fromSecret(sponsorSecret);
    const spenderKp = Keypair.fromSecret(spenderSecret);
    const spenderAuthSigner = new Ed25519Signer(
      spenderKp,
      STELLAR_CONFIG.contracts.ed25519Verifier
    );

    const amountStroops = usdcToStroops(parsed.data.amountXlm);
    const sponsorAcct = await server.getAccount(sponsorKp.publicKey());
    const sourceSeq = sponsorAcct.sequenceNumber();
    const latestLedger = (await server.getLatestLedger()).sequence;

    const invokeOp = Operation.invokeHostFunction({
      func: xdr.HostFunction.hostFunctionTypeInvokeContract(
        new xdr.InvokeContractArgs({
          contractAddress: Address.fromString(NATIVE_XLM_SAC).toScAddress(),
          functionName: "transfer",
          args: [
            Address.fromString(smartAccountId).toScVal(),
            Address.fromString(parsed.data.destination).toScVal(),
            nativeToScVal(amountStroops, { type: "i128" }),
          ],
        })
      ),
      auth: [],
    });

    const rawTx = new TransactionBuilder(
      new Account(sponsorKp.publicKey(), sourceSeq),
      { fee: BASE_FEE, networkPassphrase: STELLAR_CONFIG.networkPassphrase }
    )
      .addOperation(invokeOp)
      .setTimeout(60)
      .build();

    const sim = await server.simulateTransaction(rawTx);
    if (rpc.Api.isSimulationError(sim)) {
      return NextResponse.json(
        {
          success: false,
          rejectedOnChain: true,
          rawError: sim.error,
          error: sim.error,
        },
        { status: 422 }
      );
    }

    const discoveredAuth = sim.result?.auth ?? [];
    const signedAuth = [];
    for (const entry of discoveredAuth) {
      const cred = entry.credentials as unknown as {
        addressV2?: unknown;
        address?: unknown;
        type?: string;
      };
      const isAddressCred =
        cred?.addressV2 !== undefined ||
        cred?.address !== undefined ||
        cred?.type === "sorobanCredentialsAddress" ||
        cred?.type === "sorobanCredentialsAddressV2";

      if (isAddressCred) {
        const signed = await signAuthEntryWithSigners(
          entry,
          [spenderAuthSigner],
          {
            networkPassphrase: STELLAR_CONFIG.networkPassphrase,
            authDigestScheme: scheme,
            contextRuleIds: [RULE_ID],
            expiration: latestLedger + 120,
          }
        );
        signedAuth.push(signed);
      } else {
        signedAuth.push(entry);
      }
    }

    const signedTx = new TransactionBuilder(
      new Account(sponsorKp.publicKey(), sourceSeq),
      { fee: BASE_FEE, networkPassphrase: STELLAR_CONFIG.networkPassphrase }
    )
      .addOperation(
        Operation.invokeHostFunction({
          func: (rawTx.operations[0] as Operation.InvokeHostFunction).func,
          auth: signedAuth,
        })
      )
      .setTimeout(60)
      .build();

    const simSigned = await server.simulateTransaction(signedTx);
    if (rpc.Api.isSimulationError(simSigned)) {
      const eventStrings = (simSigned.events ?? []).map((ev) =>
        typeof ev.toXDR === "function" ? ev.toXDR("base64") : String(ev)
      );
      const decoded = decodePolicyErrorFromEvents(simSigned.error, eventStrings);
      return NextResponse.json(
        {
          success: false,
          rejectedOnChain: true,
          rawError: simSigned.error,
          decodedError: decoded,
          error:
            decoded?.message ??
            `Rejected on-chain by Smart Account policy: ${simSigned.error}`,
        },
        { status: 422 }
      );
    }

    const assembled = rpc.assembleTransaction(signedTx, simSigned).build();
    assembled.sign(sponsorKp);
    const sent = await server.sendTransaction(assembled);
    if (sent.status === "ERROR") {
      return NextResponse.json(
        { success: false, error: `Relayer submit error: ${JSON.stringify(sent)}` },
        { status: 502 }
      );
    }

    const confirmed = await waitForTxConfirmation(server, sent.hash);
    return NextResponse.json({
      success: true,
      hash: sent.hash,
      ledger: confirmed.ledger,
      explorerUrl: getExplorerTxUrl(sent.hash),
      amountXlm: parsed.data.amountXlm,
      destination: parsed.data.destination,
      smartAccountId,
    });
  } catch (error) {
    return NextResponse.json(
      {
        success: false,
        error: error instanceof Error ? error.message : "On-chain spend failed.",
      },
      { status: 500 }
    );
  }
}
