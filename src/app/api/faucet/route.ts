import { NextRequest, NextResponse } from "next/server";
import { StrKey } from "@stellar/stellar-sdk";
import { z } from "zod";
import { STELLAR_CONFIG } from "@/lib/stellar-config";

const FaucetBodySchema = z.object({
  address: z.string().trim().min(1),
});

export async function POST(request: NextRequest) {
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
