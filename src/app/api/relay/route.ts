import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { STELLAR_CONFIG } from "@/lib/stellar-config";

const RelayBodySchema = z
  .object({
    xdr: z.string().min(10).optional(),
    func: z.string().min(1).optional(),
    auth: z.array(z.string()).optional(),
  })
  .refine((data) => Boolean(data.xdr || data.func), {
    message: "Provide either xdr or func payload.",
  });

const RATE_LIMIT_WINDOW_MS = 60_000;
const RATE_LIMIT_MAX = 20;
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

export async function POST(request: NextRequest) {
  const apiKey = process.env.PRIVATE_RELAYER_API_KEY;
  if (!apiKey) {
    return NextResponse.json(
      {
        success: false,
        errorCode: "RELAYER_NOT_CONFIGURED",
        error:
          "PRIVATE_RELAYER_API_KEY is missing. Generate a free Testnet key at https://channels.openzeppelin.com/testnet/gen.",
      },
      { status: 503 }
    );
  }

  const clientIp =
    request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ||
    "unknown";
  if (isRateLimited(clientIp)) {
    return NextResponse.json(
      {
        success: false,
        errorCode: "RATE_LIMITED",
        error: "Too many relay requests. Please wait a minute and retry.",
      },
      { status: 429 }
    );
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json(
      { success: false, errorCode: "INVALID_JSON", error: "Invalid JSON body." },
      { status: 400 }
    );
  }

  const parsed = RelayBodySchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      {
        success: false,
        errorCode: "INVALID_PARAMS",
        error: parsed.error.issues[0]?.message ?? "Invalid relay payload.",
      },
      { status: 400 }
    );
  }

  try {
    const upstream = await fetch(STELLAR_CONFIG.relayerBaseUrl, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${apiKey}`,
      },
      body: JSON.stringify(parsed.data),
      cache: "no-store",
    });

    const data = await upstream.json().catch(() => ({
      success: false,
      error: "Unexpected non-JSON response from relayer upstream.",
    }));

    return NextResponse.json(data, { status: upstream.status });
  } catch (error) {
    return NextResponse.json(
      {
        success: false,
        errorCode: "UPSTREAM_ERROR",
        error:
          error instanceof Error
            ? error.message
            : "Failed to contact OpenZeppelin Channels relayer.",
      },
      { status: 502 }
    );
  }
}
