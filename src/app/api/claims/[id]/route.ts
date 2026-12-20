import { NextRequest, NextResponse } from "next/server";
import { ZodError } from "zod";
import {
  ClaimError,
  getClaim,
  resolveClaim,
  sanitizeClaim,
  submitClaim,
  verifyAuthToken,
} from "@/lib/claims";

type RouteContext = { params: Promise<{ id: string }> };

export async function GET(request: NextRequest, context: RouteContext) {
  const { id } = await context.params;
  const ownerToken = request.headers.get("x-vault-token")?.trim() ?? "";
  const claimToken = request.headers.get("x-claim-token")?.trim() ?? "";

  try {
    const claim = await getClaim(id);
    if (!claim) {
      return NextResponse.json(
        { success: false, error: "Claim invite not found." },
        { status: 404 }
      );
    }
    const isOwner = verifyAuthToken(ownerToken, claim.ownerTokenHash);
    const isRecipient = verifyAuthToken(claimToken, claim.claimSecretHash);
    return NextResponse.json({
      success: true,
      claim: sanitizeClaim(claim, isOwner || isRecipient),
    });
  } catch (error) {
    return NextResponse.json(
      {
        success: false,
        error: error instanceof Error ? error.message : "Failed to fetch claim.",
      },
      { status: 500 }
    );
  }
}

export async function PATCH(request: NextRequest, context: RouteContext) {
  const { id } = await context.params;
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json(
      { success: false, error: "Invalid JSON body." },
      { status: 400 }
    );
  }

  try {
    const { claim, claimToken } = await submitClaim(
      id,
      body as Parameters<typeof submitClaim>[1]
    );
    return NextResponse.json({
      success: true,
      claim: sanitizeClaim(claim, true),
      claimToken,
    });
  } catch (error) {
    if (error instanceof ClaimError) {
      return NextResponse.json(
        { success: false, errorCode: error.code, error: error.message },
        { status: error.httpStatus }
      );
    }
    if (error instanceof ZodError) {
      return NextResponse.json(
        { success: false, error: error.issues[0]?.message ?? "Invalid submission." },
        { status: 400 }
      );
    }
    return NextResponse.json(
      {
        success: false,
        error: error instanceof Error ? error.message : "Failed to submit claim.",
      },
      { status: 500 }
    );
  }
}

export async function POST(request: NextRequest, context: RouteContext) {
  const { id } = await context.params;
  const ownerToken = request.headers.get("x-vault-token")?.trim() ?? "";
  if (ownerToken.length < 24) {
    return NextResponse.json(
      {
        success: false,
        errorCode: "UNAUTHORIZED",
        error: "Valid x-vault-token header is required.",
      },
      { status: 401 }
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

  try {
    const claim = await resolveClaim(
      id,
      body as Parameters<typeof resolveClaim>[1],
      Date.now(),
      ownerToken
    );
    return NextResponse.json({ success: true, claim: sanitizeClaim(claim, true) });
  } catch (error) {
    if (error instanceof ClaimError) {
      return NextResponse.json(
        { success: false, errorCode: error.code, error: error.message },
        { status: error.httpStatus }
      );
    }
    if (error instanceof ZodError) {
      return NextResponse.json(
        { success: false, error: error.issues[0]?.message ?? "Invalid action." },
        { status: 400 }
      );
    }
    return NextResponse.json(
      {
        success: false,
        error: error instanceof Error ? error.message : "Failed to resolve claim.",
      },
      { status: 500 }
    );
  }
}
