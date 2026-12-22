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
import { checkRateLimit, getClientIp } from "@/lib/rate-limit";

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

const DEPLOY_WINDOW_SECONDS = 3600;
const DEPLOY_MAX_PER_IP = 10;
const DAILY_DEPLOY_WINDOW_SECONDS = 86400;
const DAILY_DEPLOY_MAX = 500;
const MAX_SEQ_RETRIES = 3;

function isBadSeqError(raw: unknown): boolean {
  let text = "";
  if (typeof raw === "string") {
    text = raw;
  } else if (raw instanceof Error) {
    text = raw.message;
  } else {
    try {
      text = JSON.stringify(raw ?? "");
    } catch {
      text = String(raw ?? "");
    }
  }
  return /tx_?bad_?seq|bad_?seq/i.test(text);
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

  const rl = await checkRateLimit({
    bucket: "deploy",
    ip: getClientIp(request.headers),
    limit: DEPLOY_MAX_PER_IP,
    windowSeconds: DEPLOY_WINDOW_SECONDS,
  });
  if (rl.limited) {
    return NextResponse.json(
      {
        success: false,
        errorCode: "RATE_LIMITED",
        error: "Too many vaults created from this IP. Please try again later.",
      },
      { status: 429 }
    );
  }

  const dailyRl = await checkRateLimit({
    bucket: "deploy_daily",
    ip: "global",
    limit: DAILY_DEPLOY_MAX,
    windowSeconds: DAILY_DEPLOY_WINDOW_SECONDS,
  });
  if (dailyRl.limited) {
    return NextResponse.json(
      {
        success: false,
        errorCode: "DAILY_DEPLOY_LIMIT_REACHED",
        error: "Daily vault deployment budget reached. Please try again tomorrow.",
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

    let contractId: string | undefined;
    let deployHash: string | undefined;
    for (let attempt = 0; attempt < MAX_SEQ_RETRIES; attempt++) {
      try {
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

        if (
          isBadSeqError(deployRes.sendTransactionResponse?.errorResult) &&
          attempt < MAX_SEQ_RETRIES - 1
        ) {
          const delayMs = 350 + attempt * 250 + Math.floor(Math.random() * 150);
          await new Promise((r) => setTimeout(r, delayMs));
          continue;
        }

        contractId = deployRes.result?.options?.contractId ?? deployTx.options.contractId;
        deployHash = deployRes.sendTransactionResponse?.hash;
        break;
      } catch (err) {
        if (isBadSeqError(err) && attempt < MAX_SEQ_RETRIES - 1) {
          const delayMs = 350 + attempt * 250 + Math.floor(Math.random() * 150);
          await new Promise((r) => setTimeout(r, delayMs));
          continue;
        }
        throw err;
      }
    }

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
