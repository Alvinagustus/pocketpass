import { NextRequest, NextResponse } from "next/server";
import { ZodError } from "zod";
import { ClaimError, getClaim, resolveClaim, submitClaim } from "@/lib/claims";

type RouteContext = { params: Promise<{ id: string }> };

export async function GET(_request: NextRequest, context: RouteContext) {
  const { id } = await context.params;
  try {
    const claim = await getClaim(id);
    if (!claim) {
      return NextResponse.json(
        { success: false, error: "Claim invite not found." },
        { status: 404 }
      );
    }
    return NextResponse.json({ success: true, claim });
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
    const claim = await submitClaim(id, body as Parameters<typeof submitClaim>[1]);
    return NextResponse.json({ success: true, claim });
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
    const claim = await resolveClaim(id, body as Parameters<typeof resolveClaim>[1]);
    return NextResponse.json({ success: true, claim });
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
