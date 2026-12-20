import { NextRequest, NextResponse } from "next/server";
import { StrKey } from "@stellar/stellar-sdk";
import { ZodError } from "zod";
import {
  createClaim,
  getClaimsPersistenceMode,
  listClaimsForVault,
  sanitizeClaim,
} from "@/lib/claims";

const CREATE_WINDOW_MS = 60_000;
const CREATE_MAX_PER_IP = 15;
const createRateStore = new Map<string, number[]>();

function isCreateRateLimited(ip: string): boolean {
  const now = Date.now();
  const timestamps = (createRateStore.get(ip) ?? []).filter(
    (ts) => now - ts < CREATE_WINDOW_MS
  );
  if (timestamps.length >= CREATE_MAX_PER_IP) {
    createRateStore.set(ip, timestamps);
    return true;
  }
  timestamps.push(now);
  createRateStore.set(ip, timestamps);
  return false;
}

export async function GET(request: NextRequest) {
  const { searchParams } = new URL(request.url);
  const vault = searchParams.get("vault")?.trim() ?? "";
  const ownerToken = request.headers.get("x-vault-token")?.trim() ?? "";

  if (!vault || !StrKey.isValidContract(vault) || ownerToken.length < 24) {
    return NextResponse.json(
      {
        success: false,
        error: "Authentication required: provide valid vault query and x-vault-token header.",
      },
      { status: 401 }
    );
  }

  try {
    const claims = await listClaimsForVault(vault, ownerToken);
    return NextResponse.json({
      success: true,
      persistence: getClaimsPersistenceMode(),
      claims: claims.map((c) => sanitizeClaim(c, true)),
    });
  } catch (error) {
    return NextResponse.json(
      {
        success: false,
        error: error instanceof Error ? error.message : "Failed to load claims.",
      },
      { status: 500 }
    );
  }
}

export async function POST(request: NextRequest) {
  const clientIp =
    request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || "unknown";
  if (isCreateRateLimited(clientIp)) {
    return NextResponse.json(
      {
        success: false,
        errorCode: "RATE_LIMITED",
        error: "Too many pass invites created. Please wait a minute and retry.",
      },
      { status: 429 }
    );
  }

  const ownerToken = request.headers.get("x-vault-token")?.trim() ?? "";
  if (ownerToken.length < 24) {
    return NextResponse.json(
      {
        success: false,
        error: "Missing or invalid x-vault-token header.",
      },
      { status: 401 }
    );
  }

  let body: Record<string, unknown>;
  try {
    body = (await request.json()) as Record<string, unknown>;
  } catch {
    return NextResponse.json(
      { success: false, error: "Invalid JSON body." },
      { status: 400 }
    );
  }

  const vaultContractId =
    typeof body.vaultContractId === "string" ? body.vaultContractId.trim() : "";
  if (!vaultContractId || !StrKey.isValidContract(vaultContractId)) {
    return NextResponse.json(
      { success: false, error: "Valid vaultContractId (C...) is required." },
      { status: 400 }
    );
  }

  try {
    const claim = await createClaim(
      { ...(body as Parameters<typeof createClaim>[0]), vaultContractId },
      Date.now(),
      ownerToken
    );
    const origin = request.headers.get("origin") ?? "";
    const url = origin ? `${origin}/pass/${claim.id}` : `/pass/${claim.id}`;
    return NextResponse.json(
      {
        success: true,
        id: claim.id,
        url,
        expiresAt: claim.expiresAt,
        claim: sanitizeClaim(claim, true),
      },
      { status: 201 }
    );
  } catch (error) {
    if (error instanceof ZodError) {
      return NextResponse.json(
        { success: false, error: error.issues[0]?.message ?? "Invalid claim input." },
        { status: 400 }
      );
    }
    return NextResponse.json(
      {
        success: false,
        error: error instanceof Error ? error.message : "Failed to create claim.",
      },
      { status: 500 }
    );
  }
}
