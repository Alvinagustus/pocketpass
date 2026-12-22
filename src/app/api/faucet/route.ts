import { NextRequest, NextResponse } from "next/server";
import { StrKey } from "@stellar/stellar-sdk";
import { z } from "zod";
import { STELLAR_CONFIG } from "@/lib/stellar-config";
import { checkRateLimit, getClientIp } from "@/lib/rate-limit";

const FAUCET_WINDOW_SECONDS = 300;
const FAUCET_MAX_PER_IP = 5;

const FaucetBodySchema = z.object({
  address: z.string().trim().min(1),
});

export async function POST(request: NextRequest) {
  const rl = await checkRateLimit({
    bucket: "faucet",
    ip: getClientIp(request.headers),
    limit: FAUCET_MAX_PER_IP,
    windowSeconds: FAUCET_WINDOW_SECONDS,
  });
  if (rl.limited) {
    return NextResponse.json(
      {
        success: false,
        errorCode: "RATE_LIMITED",
        error: "Too many Friendbot requests. Please wait a few minutes and retry.",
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

  const parsed = FaucetBodySchema.safeParse(body);
  if (!parsed.success || !StrKey.isValidEd25519PublicKey(parsed.data.address)) {
    return NextResponse.json(
      { success: false, error: "Provide a valid Stellar G... public key for Friendbot." },
      { status: 400 }
    );
  }

  try {
    const url = `${STELLAR_CONFIG.friendbotUrl}?addr=${encodeURIComponent(parsed.data.address)}`;
    const res = await fetch(url, { method: "GET", cache: "no-store" });
    const data = await res.json().catch(() => null);
    if (!res.ok) {
      return NextResponse.json(
        { success: false, error: data?.detail ?? "Friendbot request failed." },
        { status: res.status }
      );
    }
    return NextResponse.json({ success: true, hash: data?.hash ?? null });
  } catch (error) {
    return NextResponse.json(
      {
        success: false,
        error: error instanceof Error ? error.message : "Failed to reach Friendbot.",
      },
      { status: 502 }
    );
  }
}
