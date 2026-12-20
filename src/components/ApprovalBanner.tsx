"use client";

import { Check, KeyRound, ShieldAlert, X } from "lucide-react";
import type { ClaimRecord } from "@/lib/claims";

interface ApprovalBannerProps {
  claims: ClaimRecord[];
  busyId: string | null;
  onApprove: (claim: ClaimRecord) => void;
  onReject: (claim: ClaimRecord) => void;
}

export function ApprovalBanner({
  claims,
  busyId,
  onApprove,
  onReject,
}: ApprovalBannerProps) {
  const pendingApproval = claims.filter((c) => c.status === "PENDING_APPROVAL");
  if (pendingApproval.length === 0) return null;

  return (
    <div className="space-y-3">
      {pendingApproval.map((claim) => (
        <div
          key={claim.id}
          className="rounded-2xl border border-amber-300/80 bg-amber-50 p-4 shadow-sm sm:p-5"
        >
          <div className="flex flex-wrap items-start justify-between gap-4">
            <div className="space-y-1.5">
              <div className="inline-flex items-center gap-1.5 text-xs font-semibold tracking-wide text-amber-800 uppercase">
                <ShieldAlert className="h-4 w-4" />
                2-Step Approval Required
              </div>
              <h3 className="text-base font-semibold text-slate-900">
                {claim.label} ({claim.dailyCapUsdc} {claim.asset ?? "XLM"}/day)
              </h3>
              <p className="text-sm text-slate-700">
                Device:{" "}
                <span className="font-medium text-slate-900">
                  {claim.deviceLabel ?? "Unknown device"}
                </span>{" "}
                · {claim.signerType ?? "ed25519"} · Key{" "}
                <span className="font-mono text-xs text-slate-600">
                  {claim.keyFingerprint ?? "pending"}
                </span>
              </p>
            </div>

            <div className="rounded-xl border border-amber-300 bg-white px-4 py-2 text-center">
              <p className="flex items-center justify-center gap-1 text-[11px] font-medium text-slate-500 uppercase">
                <KeyRound className="h-3 w-3" /> SAS Code
              </p>
              <p className="font-mono text-2xl font-bold tracking-[0.22em] text-slate-900">
                {claim.sasCode}
              </p>
            </div>
          </div>

          <div className="mt-4 flex flex-wrap items-center gap-2.5">
            <button
              type="button"
              disabled={busyId === claim.id}
              onClick={() => onApprove(claim)}
              className="inline-flex cursor-pointer items-center gap-1.5 rounded-xl bg-teal-700 px-4 py-2 text-sm font-semibold text-white transition hover:bg-teal-800 disabled:opacity-50"
            >
              <Check className="h-4 w-4" />
              {busyId === claim.id ? "Signing On-Chain..." : "Approve On-Chain"}
            </button>
            <button
              type="button"
              disabled={busyId === claim.id}
              onClick={() => onReject(claim)}
              className="inline-flex cursor-pointer items-center gap-1.5 rounded-xl border border-slate-300 bg-white px-4 py-2 text-sm font-medium text-slate-700 transition hover:bg-slate-100 disabled:opacity-50"
            >
              <X className="h-4 w-4" />
              Reject &amp; Burn
            </button>
            <span className="text-xs text-amber-900/80">
              Confirm this 4-digit code matches the recipient device before approving.
            </span>
          </div>
        </div>
      ))}
    </div>
  );
}
