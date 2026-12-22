"use client";

import { useState } from "react";
import { Check, KeyRound, Loader2, ShieldAlert, X } from "lucide-react";
import type { ClaimRecord } from "@/lib/claims";

interface ApprovalBannerProps {
  claims: ClaimRecord[];
  busyId: string | null;
  onApprove: (claim: ClaimRecord) => void;
  onReject: (claim: ClaimRecord) => void;
}

export function VerificationTile({ code }: { code?: string }) {
  return (
    <div className="verification-tile">
      <p className="flex items-center justify-center gap-1.5 text-xs font-bold text-amber-900">
        <KeyRound size={15} /> SAS code
      </p>
      {code ? (
        <p className="mt-1 pl-[.16em] font-mono text-[2.5rem] leading-tight font-bold tracking-[.16em]">{code}</p>
      ) : (
        <p className="mt-2 text-sm font-semibold">Code unavailable</p>
      )}
    </div>
  );
}

export function DeviceDetails({ claim }: { claim: ClaimRecord }) {
  return (
    <p className="text-sm leading-6 text-slate-600">
      <bdi className="font-semibold text-slate-800">{claim.deviceLabel ?? "Unknown device"}</bdi>
      {" · "}{claim.signerType === "webauthn" ? "Passkey" : "Browser key"}
      {claim.keyFingerprint && <span className="font-mono text-xs"> · {claim.keyFingerprint}</span>}
    </p>
  );
}

export function ApprovalBanner({ claims, busyId, onApprove, onReject }: ApprovalBannerProps) {
  const [confirmRejectId, setConfirmRejectId] = useState<string | null>(null);
  const pendingApproval = claims.filter((c) => c.status === "PENDING_APPROVAL");
  if (!pendingApproval.length) return null;

  return (
    <section className="space-y-3" aria-label="Pending approvals" aria-live="polite">
      {pendingApproval.map((claim) => (
        <article key={claim.id} className="approval-panel grid items-center gap-4 sm:grid-cols-[auto_minmax(0,1fr)] sm:gap-x-6">
          <VerificationTile code={claim.sasCode} />
          <div className="space-y-1.5">
            <p className="eyebrow flex items-center gap-2 text-amber-900">
              <ShieldAlert size={17} /> Approval required
            </p>
            <h2 className="section-title">
              <bdi>{claim.label}</bdi>{" · "}
              <span className="font-mono text-base">{claim.dailyCapUsdc} {claim.asset ?? "XLM"}/day</span>
            </h2>
            <DeviceDetails claim={claim} />
            <p className="text-sm font-medium text-amber-950">
              Only approve if all four digits match the code on the recipient’s device.
            </p>
          </div>
          <div className="flex flex-wrap gap-2 sm:col-start-2">
            <button
              type="button"
              disabled={busyId === claim.id || !claim.sasCode}
              onClick={() => onApprove(claim)}
              className="action primary max-sm:grow"
            >
              {busyId === claim.id ? <Loader2 className="animate-spin" /> : <Check />}
              {busyId === claim.id ? "Updating..." : "Approve pass"}
            </button>
            {confirmRejectId === claim.id ? (
              <>
                <button
                  type="button"
                  disabled={busyId === claim.id}
                  onClick={() => {
                    setConfirmRejectId(null);
                    onReject(claim);
                  }}
                  className="action bg-rose-700 text-white hover:bg-rose-800 max-sm:grow"
                >
                  Confirm reject
                </button>
                <button
                  type="button"
                  disabled={busyId === claim.id}
                  onClick={() => setConfirmRejectId(null)}
                  className="action secondary max-sm:grow"
                >
                  Cancel
                </button>
              </>
            ) : (
              <button
                type="button"
                disabled={busyId === claim.id}
                onClick={() => setConfirmRejectId(claim.id)}
                className="action secondary text-rose-800 max-sm:grow"
              >
                <X /> Reject
              </button>
            )}
          </div>
        </article>
      ))}
    </section>
  );
}
