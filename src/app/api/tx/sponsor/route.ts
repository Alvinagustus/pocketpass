import { NextRequest, NextResponse } from "next/server";
import {
  Account,
  BASE_FEE,
  Keypair,
  Operation,
  TransactionBuilder,
  rpc,
  xdr,
} from "@stellar/stellar-sdk";
import { decodeContractError } from "smart-account-kit";
import { z } from "zod";
import { STELLAR_CONFIG } from "@/lib/stellar-config";
import { decodePolicyErrorFromEvents } from "@/lib/policies";

const SponsorBodySchema = z.object({
  funcXdr: z.string().min(10).max(16384),
  authXdrs: z.array(z.string().min(4).max(16384)).max(16).default([]),
});

const RATE_LIMIT_WINDOW_MS = 60_000;
const RATE_LIMIT_MAX = 25;
const rateLimitStore = new Map<string, number[]>();

function isRateLimited(ip: string): boolean {
  const now = Date.now();
  const timestamps = (rateLimitStore.get(ip) ?? []).filter(
    (ts) => now - ts < RATE_LIMIT_WINDOW_MS
  );
  if (timestamps.length >= RATE_LIMIT_MAX) {
    rateLimitStore.set(ip, timestamps);
    return true;
  }
  timestamps.push(now);
  rateLimitStore.set(ip, timestamps);
  return false;
}

async function waitForTx(server: rpc.Server, hash: string) {
  for (let i = 0; i < 30; i++) {
    const res = await server.getTransaction(hash);
    if (res.status === "SUCCESS") return res;
    if (res.status === "FAILED") {
      throw new Error(`Transaction ${hash} failed on-chain.`);
    }
    await new Promise((r) => setTimeout(r, 1500));
  }
  throw new Error(`Transaction ${hash} timed out waiting for ledger confirmation.`);
}

function extractDecodedError(sim: rpc.Api.SimulateTransactionErrorResponse) {
  const direct = decodeContractError(sim.error);
  if (direct) {
    return {
      code: direct.contractCode ?? null,
      name: direct.contractErrorName ?? null,
      message: direct.message,
    };
  }
  const eventTexts = (sim.events ?? []).map((e) => {
    try {
      return e.toXdr("base64");
    } catch {
      return "";
    }
  });
  for (const text of [sim.error, ...eventTexts]) {
    const fromEvents = decodePolicyErrorFromEvents(text);
    if (fromEvents) {
      return {
        code: fromEvents.contractCode,
        name: fromEvents.contractErrorName,
        message: fromEvents.message,
      };
    }
  }
  return null;
}

export async function POST(request: NextRequest) {
  const sponsorSecret = process.env.TESTNET_DEMO_SPONSOR_SECRET;
  if (!sponsorSecret) {
    return NextResponse.json(
      {
        success: false,
        error: "TESTNET_DEMO_SPONSOR_SECRET is not configured on this server.",
      },
      { status: 503 }
    );
  }

  const clientIp =
    request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || "unknown";
  if (isRateLimited(clientIp)) {
    return NextResponse.json(
      {
        success: false,
        errorCode: "RATE_LIMITED",
        error: "Too many sponsored transactions. Please wait a minute and retry.",
      },
      { status: 429 }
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

  const parsed = SponsorBodySchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      {
        success: false,
        error: parsed.error.issues[0]?.message ?? "Invalid sponsor payload.",
      },
      { status: 400 }
    );
  }

  try {
    const sponsorKp = Keypair.fromSecret(sponsorSecret);
    const server = new rpc.Server(STELLAR_CONFIG.rpcUrl);
    const sponsorAcct = await server.getAccount(sponsorKp.publicKey());

    const func = xdr.HostFunction.fromXDR(parsed.data.funcXdr, "base64");
    const auth = parsed.data.authXdrs.map((entryXdr) =>
      xdr.SorobanAuthorizationEntry.fromXDR(entryXdr, "base64")
    );

    const tx = new TransactionBuilder(
      new Account(sponsorKp.publicKey(), sponsorAcct.sequenceNumber()),
      {
        fee: BASE_FEE,
        networkPassphrase: STELLAR_CONFIG.networkPassphrase,
      }
    )
      .addOperation(
        Operation.invokeHostFunction({
          func,
          auth,
        })
      )
      .setTimeout(90)
      .build();

    const sim = await server.simulateTransaction(tx);
    if (rpc.Api.isSimulationError(sim)) {
      const decoded = extractDecodedError(sim);
      return NextResponse.json(
        {
          success: false,
          rejectedOnChain: true,
          rawError: sim.error,
          decodedError: decoded,
          error: decoded
            ? `Rejected on-chain: ${decoded.name ?? decoded.message ?? sim.error}`
            : `Rejected on-chain: ${sim.error}`,
        },
        { status: 422 }
      );
    }

    const prepared = rpc.assembleTransaction(tx, sim).build();
    prepared.sign(sponsorKp);

    const sent = await server.sendTransaction(prepared);
    if (sent.status !== "PENDING") {
      return NextResponse.json(
        {
          success: false,
          error: `Unexpected RPC send status: ${sent.status}`,
          rawError: JSON.stringify(sent.errorResult ?? null),
        },
        { status: 502 }
      );
    }

    const confirmed = await waitForTx(server, sent.hash);
    const returnValueXdr =
      confirmed.status === "SUCCESS" && confirmed.returnValue
        ? confirmed.returnValue.toXDR("base64")
        : null;

    return NextResponse.json({
      success: true,
      hash: sent.hash,
      ledger: confirmed.status === "SUCCESS" ? confirmed.ledger : null,
      returnValueXdr,
      sponsorPublicKey: sponsorKp.publicKey(),
    });
  } catch (error) {
    return NextResponse.json(
      {
        success: false,
        error:
          error instanceof Error
            ? error.message
            : "Failed to sponsor transaction on Stellar Testnet.",
      },
      { status: 502 }
    );
  }
}
