"use client";

import { use, useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { Keypair } from "@stellar/stellar-sdk";
import {
  ArrowLeft,
  ArrowRight,
  Hourglass,
  Loader2,
  CheckCircle2,
  ExternalLink,
  Fingerprint,
  KeyRound,
  ShieldAlert,
  XCircle,
} from "lucide-react";
import { VerificationTile, DeviceDetails } from "@/components/ApprovalBanner";
import { displayError } from "@/components/ActivityLog";
import { PocketPassBrand } from "@/components/TactileCard";
import type { ClaimRecord } from "@/lib/claims";
import { getExplorerTxUrl } from "@/lib/stellar-config";
import { bytesToHex, registerPocketPasskey } from "@/lib/webauthn-p256";

export default function RecipientClaimPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = use(params);
  const [claim, setClaim] = useState<ClaimRecord | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [deviceLabel, setDeviceLabel] = useState("My Travel Device");
  const [submitting, setSubmitting] = useState(false);

  const fetchClaim = useCallback(async () => {
    try {
      const claimToken =
        typeof window !== "undefined"
          ? localStorage.getItem(`pocketpass:claimtoken:${id}`) ?? ""
          : "";
      const headers: Record<string, string> = claimToken
        ? { "x-claim-token": claimToken }
        : {};
      const res = await fetch(`/api/claims/${encodeURIComponent(id)}`, {
        cache: "no-store",
        headers,
      });
      const data = (await res.json()) as { claim?: ClaimRecord; error?: string };
      if (!res.ok || !data.claim) {
        setError(data.error ?? "Invite link not found.");
        setClaim(null);
      } else {
        setClaim(data.claim);
        setError(null);
      }
    } catch {
      setError("Failed to load invite claim.");
    } finally {
      setLoading(false);
    }
  }, [id]);

  useEffect(() => {
    const initial = setTimeout(() => {
      void fetchClaim();
    }, 0);
    const timer = setInterval(fetchClaim, 3000);
    return () => {
      clearTimeout(initial);
      clearInterval(timer);
    };
  }, [fetchClaim]);

  async function submitPublicKey(input: {
    signerType: "webauthn" | "ed25519";
    publicKey: string;
    credentialId?: string;
  }) {
    setSubmitting(true);
    setError(null);
    try {
      const res = await fetch(`/api/claims/${encodeURIComponent(id)}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          signerType: input.signerType,
          publicKey: input.publicKey,
          credentialId: input.credentialId,
          deviceLabel: deviceLabel.trim() || "Secondary Device",
        }),
      });
      const data = (await res.json()) as {
        claim?: ClaimRecord;
        claimToken?: string;
        error?: string;
      };
      if (!res.ok || !data.claim) {
        setError(data.error ?? "Failed to submit claim.");
        return;
      }
      if (data.claimToken) {
        localStorage.setItem(`pocketpass:claimtoken:${id}`, data.claimToken);
      }
      setClaim(data.claim);
    } catch {
      setError("Network error while submitting claim.");
    } finally {
      setSubmitting(false);
    }
  }

  async function handleCreatePasskey() {
    setError(null);
    try {
      const { credentialId, publicKeyHex } = await registerPocketPasskey({
        userName: `pass-${id.slice(0, 8)}`,
        displayName: claim?.label ?? "PocketPass Recipient",
      });

      // Only PUBLIC Passkey metadata stored locally. Private key never leaves the authenticator chip.
      localStorage.setItem(
        `pocketpass:spender:${id}`,
        JSON.stringify({
          signerType: "webauthn",
          publicKeyHex,
          credentialId,
          deviceLabel: deviceLabel.trim() || "Passkey Device",
        })
      );

      await submitPublicKey({
        signerType: "webauthn",
        publicKey: publicKeyHex,
        credentialId,
      });
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "Could not create WebAuthn passkey."
      );
    }
  }

  async function handleDemoEd25519() {
    const kp = Keypair.random();
    const publicKeyHex = bytesToHex(kp.rawPublicKey());
    const credentialId = `ed25519-${kp.publicKey().slice(0, 10)}`;

    // Store private key ONLY in the recipient's browser localStorage. Never sent to server.
    localStorage.setItem(
      `pocketpass:spender:${id}`,
      JSON.stringify({
        signerType: "ed25519",
        secret: kp.secret(),
        publicKey: kp.publicKey(),
        publicKeyHex,
        credentialId,
        deviceLabel: deviceLabel.trim() || "Secondary Device",
      })
    );

    await submitPublicKey({
      signerType: "ed25519",
      publicKey: publicKeyHex,
      credentialId,
    });
  }

  const asset = claim?.asset ?? "XLM";

  return (
    <main className="mx-auto max-w-[34rem] px-4 py-5 sm:py-12">
      <div className="mb-5 flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
        <PocketPassBrand />
        <Link href="/" className="text-link"><ArrowLeft size={16} /> Card Studio</Link>
      </div>
      <div className="panel space-y-6 sm:p-8">
        {loading ? (
          <p className="flex items-center gap-3 text-sm font-semibold" role="status">
            <Loader2 size={18} className="animate-spin text-brand" /> Loading your invite...
          </p>
        ) : error && !claim ? (
          <div className="space-y-3 py-5 text-center" role="alert">
            <ShieldAlert className="mx-auto size-10 text-rose-700" />
            <h1 className="section-title">Invite unavailable</h1>
            <p className="text-sm text-slate-600">{displayError(error)}</p>
          </div>
        ) : claim ? (
          <>
            <div className="border-b border-line pb-5">
              <p className="eyebrow text-brand">Pass invite · Stellar Testnet</p>
              <h1 className="mt-2 text-3xl font-extrabold tracking-tight">{claim.label}</h1>
              <p className="mt-2 text-sm text-slate-600">
                Daily limit <span className="ml-1 font-mono font-semibold text-slate-900">{claim.dailyCapUsdc} {asset}</span>
              </p>
            </div>

            {claim.status === "PENDING_CLAIM" && (
              <div className="space-y-5">
                <div>
                  <h2 className="section-title">1 of 2 · Link your device</h2>
                  <p className="mt-2 text-sm leading-relaxed text-slate-600">
                    Create a passkey, then compare your four-digit code with the owner. You can only spend after they approve.
                  </p>
                </div>
                <div>
                  <label htmlFor="device" className="form-label">Device name</label>
                  <input
                    id="device"
                    value={deviceLabel}
                    onChange={(e) => setDeviceLabel(e.target.value)}
                    placeholder="My Travel Device"
                    className="control"
                  />
                </div>
                <div className="space-y-3">
                  <button type="button" disabled={submitting} onClick={handleCreatePasskey} className="action primary w-full">
                    {submitting ? <Loader2 className="animate-spin" /> : <Fingerprint />}
                    {submitting ? "Linking device..." : "Create a passkey"}
                  </button>
                  <button type="button" disabled={submitting} onClick={handleDemoEd25519} className="action secondary w-full">
                    <KeyRound /> Use a browser key instead
                  </button>
                  {error && <p className="text-sm font-medium text-rose-800" role="alert">{displayError(error)}</p>}
                </div>
                <p className="text-sm leading-relaxed text-slate-600">
                  A passkey uses your device’s screen lock. A browser key is stored only in this browser and is lost if you clear site data.
                </p>
              </div>
            )}

            {claim.status === "PENDING_APPROVAL" && (
              <section className="approval-panel space-y-4 text-center" role="status">
                <h2 className="flex items-center justify-center gap-2 font-bold text-amber-950">
                  <Hourglass size={18} /> 2 of 2 · Waiting for approval
                </h2>
                <VerificationTile code={claim.sasCode} />
                <p className="text-sm leading-relaxed font-medium text-amber-950">
                  {claim.sasCode
                    ? "Compare this code directly with the owner. This page updates automatically after approval."
                    : "Open this invite in the browser where you claimed it to see your code."}
                </p>
                <DeviceDetails claim={claim} />
              </section>
            )}

            {claim.status === "APPROVED" && (
              <section className="space-y-3 text-center" role="status">
                <CheckCircle2 className="mx-auto size-10 text-brand" />
                <h2 className="section-title">Pass approved</h2>
                <p className="text-sm leading-relaxed text-slate-600">
                  {claim.frozen ? "The owner has paused spending on this pass." : "Open Spender View on the device you linked to start spending."}
                  {" "}This one-time invite is now closed.
                </p>
                <Link href={`/?tab=spender&pass=${encodeURIComponent(claim.id)}`} className="action primary w-full">
                  Open Spender View <ArrowRight />
                </Link>
                {claim.txHash && (
                  <a href={getExplorerTxUrl(claim.txHash)} target="_blank" rel="noreferrer" className="text-link">
                    View approval on Stellar Expert <ExternalLink size={15} />
                  </a>
                )}
              </section>
            )}

            {(claim.status === "REJECTED" || claim.status === "EXPIRED") && (
              <section className="space-y-2 rounded-2xl border border-rose-200 bg-rose-50 p-5 text-center" role="status">
                <XCircle className="mx-auto size-9 text-rose-700" />
                <h2 className="section-title text-rose-950">Invite {claim.status === "REJECTED" ? "rejected" : "expired"}</h2>
                <p className="text-sm text-rose-900">No spending access was granted. Ask the owner for a new invite link.</p>
              </section>
            )}
          </>
        ) : null}
      </div>
    </main>
  );
}
