import { NextRequest, NextResponse } from "next/server";
import { randomBytes } from "node:crypto";
import {
  Keypair,
  TransactionBuilder,
  rpc,
} from "@stellar/stellar-sdk";
import { Client as SmartAccountClient } from "smart-account-kit-bindings";
import { z } from "zod";
import { STELLAR_CONFIG } from "@/lib/stellar-config";

const DeployBodySchema = z.object({
  ownerPublicKeyHex: z
    .string()
    .trim()
    .regex(/^[0-9a-fA-F]+$/, "ownerPublicKeyHex must be hex.")
    .min(64)
    .max(260),
  signerType: z.enum(["ed25519", "webauthn"]).default("ed25519"),
  credentialId: z.string().trim().min(1).max(256).optional(),
});

const DEPLOY_WINDOW_MS = 60 * 60 * 1000; // 1 hour
const DEPLOY_MAX_PER_IP = 5;
const deployRateStore = new Map<string, number[]>();

function isDeployRateLimited(ip: string): boolean {
  const now = Date.now();
  const timestamps = (deployRateStore.get(ip) ?? []).filter(
    (ts) => now - ts < DEPLOY_WINDOW_MS
  );
  if (timestamps.length >= DEPLOY_MAX_PER_IP) {
    deployRateStore.set(ip, timestamps);
    return true;
  }
  timestamps.push(now);
  deployRateStore.set(ip, timestamps);
  return false;
}

function hexToBuffer(hex: string): Buffer {
  return Buffer.from(hex.replace(/^0x/i, ""), "hex");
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
  throw new Error(`Transaction ${hash} timed out.`);
}

export async function POST(request: NextRequest) {
  const sponsorSecret = process.env.TESTNET_DEMO_SPONSOR_SECRET;
  if (!sponsorSecret) {
    return NextResponse.json(
      {
        success: false,
        error: "Deployment sponsor is not configured on this server.",
      },
      { status: 503 }
    );
  }

  const clientIp =
    request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || "unknown";
  if (isDeployRateLimited(clientIp)) {
    return NextResponse.json(
      {
        success: false,
        errorCode: "RATE_LIMITED",
        error: "Too many vaults created from this IP. Please try again later.",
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

  const parsed = DeployBodySchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      {
        success: false,
        error: parsed.error.issues[0]?.message ?? "Invalid deploy payload.",
      },
      { status: 400 }
    );
  }

  try {
    const sponsorKp = Keypair.fromSecret(sponsorSecret);
    const server = new rpc.Server(STELLAR_CONFIG.rpcUrl);
    const salt = randomBytes(32);

    const ownerSigner =
      parsed.data.signerType === "webauthn"
        ? (() => {
            if (!parsed.data.credentialId) {
              throw new Error("credentialId is required for WebAuthn owner signer.");
            }
            const credBytes = Buffer.from(parsed.data.credentialId, "base64url");
            const keyData = Buffer.concat([
              hexToBuffer(parsed.data.ownerPublicKeyHex),
              credBytes,
            ]);
            return {
              tag: "External" as const,
              values: [STELLAR_CONFIG.contracts.webauthnVerifier, keyData] as const,
            };
          })()
        : {
            tag: "External" as const,
            values: [
              STELLAR_CONFIG.contracts.ed25519Verifier,
              hexToBuffer(parsed.data.ownerPublicKeyHex),
            ] as const,
          };

    const deployTx = await SmartAccountClient.deploy(
      {
        signers: [ownerSigner as never],
        policies: new Map(),
      },
      {
        networkPassphrase: STELLAR_CONFIG.networkPassphrase,
        rpcUrl: STELLAR_CONFIG.rpcUrl,
        wasmHash: STELLAR_CONFIG.accountWasmHash,
        salt,
        publicKey: sponsorKp.publicKey(),
        signTransaction: async (xdrStr: string) => {
          const t = TransactionBuilder.fromXDR(xdrStr, STELLAR_CONFIG.networkPassphrase);
          t.sign(sponsorKp);
          return { signedTxXdr: t.toXDR(), signerAddress: sponsorKp.publicKey() };
        },
      }
    );

    const deployRes = await deployTx.signAndSend({
      signTransaction: async (xdrStr: string) => {
        const t = TransactionBuilder.fromXDR(xdrStr, STELLAR_CONFIG.networkPassphrase);
        t.sign(sponsorKp);
        return { signedTxXdr: t.toXDR(), signerAddress: sponsorKp.publicKey() };
      },
    });

    const contractId = deployRes.result?.options?.contractId ?? deployTx.options.contractId;
    const deployHash = deployRes.sendTransactionResponse?.hash;
    if (!contractId || !deployHash) {
      throw new Error("Failed to obtain deployed Smart Account contractId.");
    }
    await waitForTx(server, deployHash);

    // Zero sponsor funding: users fund their own Vault via Friendbot or wallet transfer.
    return NextResponse.json({
      success: true,
      contractId,
      deployTxHash: deployHash,
      fundTxHash: null,
      initialFundXlm: 0,
    });
  } catch (error) {
    return NextResponse.json(
      {
        success: false,
        error:
          error instanceof Error ? error.message : "Failed to deploy Smart Account vault.",
      },
      { status: 502 }
    );
  }
}
