import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { STELLAR_CONFIG } from "@/lib/stellar-config";
import { checkRateLimit, getClientIp } from "@/lib/rate-limit";
import { validateRelayPayload } from "@/lib/relay-guard";

const RelayBodySchema = z
  .object({
    xdr: z.string().min(10).optional(),
    func: z.string().min(1).optional(),
    auth: z.array(z.string()).optional(),
  })
  .refine((data) => Boolean(data.xdr || data.func), {
    message: "Provide either xdr or func payload.",
  });

const RATE_LIMIT_WINDOW_SECONDS = 60;
const RATE_LIMIT_MAX = 20;
const DAILY_RATE_LIMIT_WINDOW_SECONDS = 86400;
const DAILY_RATE_LIMIT_MAX = 2000;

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

  const rl = await checkRateLimit({
    bucket: "relay",
    ip: getClientIp(request.headers),
    limit: RATE_LIMIT_MAX,
    windowSeconds: RATE_LIMIT_WINDOW_SECONDS,
  });
  if (rl.limited) {
    return NextResponse.json(
      {
        success: false,
        errorCode: "RATE_LIMITED",
        error: "Too many relay requests. Please wait a minute and retry.",
      },
      { status: 429 }
    );
  }

  const dailyRl = await checkRateLimit({
    bucket: "relay_daily",
    ip: "global",
    limit: DAILY_RATE_LIMIT_MAX,
    windowSeconds: DAILY_RATE_LIMIT_WINDOW_SECONDS,
  });
  if (dailyRl.limited) {
    return NextResponse.json(
      {
        success: false,
        errorCode: "DAILY_RELAY_LIMIT_REACHED",
        error: "Daily relay transaction budget reached. Please try again tomorrow.",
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

  const guard = validateRelayPayload(parsed.data);
  if (!guard.ok) {
    return NextResponse.json(
      {
        success: false,
        errorCode: "RELAY_POLICY_REJECTED",
        error: guard.reason,
      },
      { status: 403 }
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

    if (upstream.status === 429 || upstream.status >= 500) {
      return NextResponse.json(
        {
          success: false,
          errorCode: upstream.status === 429 ? "RELAYER_RATE_LIMITED" : "RELAYER_UNAVAILABLE",
          retryable: true,
          error:
            upstream.status === 429
              ? "OpenZeppelin Channels relayer is temporarily rate limited. Please retry shortly."
              : "OpenZeppelin Channels relayer is temporarily unavailable. Please retry shortly.",
        },
        { status: upstream.status }
      );
    }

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
