import { NextRequest, NextResponse } from "next/server";
import { ZodError } from "zod";
import { createClaim, getClaimsPersistenceMode, listClaims } from "@/lib/claims";

export async function GET() {
  try {
    const claims = await listClaims();
    return NextResponse.json({ success: true, persistence: getClaimsPersistenceMode(), claims });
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
    const claim = await createClaim(body as Parameters<typeof createClaim>[0]);
    const origin = request.headers.get("origin") ?? "";
    const url = origin ? `${origin}/pass/${claim.id}` : `/pass/${claim.id}`;
    return NextResponse.json(
      {
        success: true,
        id: claim.id,
        url,
        expiresAt: claim.expiresAt,
        claim,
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
