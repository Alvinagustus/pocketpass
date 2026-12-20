"use client";

import { use, useCallback, useEffect, useState } from "react";
import Link from "next/link";
import {
  ArrowLeft,
  CheckCircle2,
  Fingerprint,
  KeyRound,
  ShieldAlert,
  XCircle,
} from "lucide-react";
import type { ClaimRecord } from "@/lib/claims";

function bytesToHex(bytes: Uint8Array): string {
  return Array.from(bytes)
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

export default function RecipientClaimPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = use(params);
  const [claim, setClaim] = useState<ClaimRecord | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [deviceLabel, setDeviceLabel] = useState("Android Chrome");
  const [submitting, setSubmitting] = useState(false);

  const fetchClaim = useCallback(async () => {
    try {
      const res = await fetch(`/api/claims/${encodeURIComponent(id)}`, { cache: "no-store" });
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
    fetchClaim();
    const timer = setInterval(fetchClaim, 3000);
    return () => clearInterval(timer);
  }, [fetchClaim]);

  async function submitPublicKey(publicKey: string, credentialId?: string) {
    setSubmitting(true);
    setError(null);
    try {
      const res = await fetch(`/api/claims/${encodeURIComponent(id)}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          publicKey,
          credentialId,
          deviceLabel: deviceLabel.trim() || "Secondary Device",
        }),
      });
      const data = (await res.json()) as { claim?: ClaimRecord; error?: string };
      if (!res.ok || !data.claim) {
        setError(data.error ?? "Failed to submit claim.");
        return;
      }
      setClaim(data.claim);
    } catch {
      setError("Network error while submitting claim.");
    } finally {
      setSubmitting(false);
    }
  }

  async function handleCreatePasskey() {
    if (typeof window === "undefined" || !("PublicKeyCredential" in window)) {
      setError("WebAuthn Passkey is not available here. Use Demo Ed25519 Key instead.");
      return;
    }
    try {
      const challenge = crypto.getRandomValues(new Uint8Array(32));
      const userId = crypto.getRandomValues(new Uint8Array(16));
      const credential = (await navigator.credentials.create({
        publicKey: {
          challenge,
          rp: { name: "PocketPass (Testnet)" },
          user: {
            id: userId,
            name: `pass-${id.slice(0, 6)}`,
            displayName: claim?.label ?? "PocketPass Recipient",
          },
          pubKeyCredParams: [{ alg: -7, type: "public-key" }],
          authenticatorSelection: {
            residentKey: "preferred",
            userVerification: "preferred",
          },
          timeout: 60000,
        },
      })) as PublicKeyCredential | null;

      if (!credential) {
        setError("Passkey creation was cancelled.");
        return;
      }
      const response = credential.response as AuthenticatorAttestationResponse;
      const spki = response.getPublicKey?.();
      const pubBytes = spki ? new Uint8Array(spki) : new Uint8Array(credential.rawId);
      await submitPublicKey(bytesToHex(pubBytes), credential.id);
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "Could not create WebAuthn passkey."
      );
    }
  }

  async function handleDemoEd25519() {
    const demoBytes = crypto.getRandomValues(new Uint8Array(32));
    await submitPublicKey(bytesToHex(demoBytes), `demo-ed25519-${id.slice(0, 8)}`);
  }

  return (
    <main className="mx-auto min-h-screen max-w-lg px-4 py-12">
      <Link
        href="/"
        className="inline-flex items-center gap-1.5 text-sm font-medium text-slate-600 transition hover:text-slate-900"
      >
        <ArrowLeft className="h-4 w-4" /> Back to Card Studio
      </Link>

      <div className="mt-5 rounded-3xl border border-[#ddd9cf] bg-white p-6 shadow-sm sm:p-8">
        {loading ? (
          <p className="text-sm text-slate-500">Loading spending pass invite...</p>
        ) : error && !claim ? (
          <div className="space-y-2 text-center">
            <ShieldAlert className="mx-auto h-10 w-10 text-rose-700" />
            <h1 className="text-lg font-semibold text-slate-900">Invite unavailable</h1>
            <p className="text-sm text-slate-600">{error}</p>
          </div>
        ) : claim ? (
          <div className="space-y-5">
            <div>
              <p className="text-xs font-semibold tracking-wider text-teal-800 uppercase">
                2-Step Passkey Claim
              </p>
              <h1 className="mt-1 text-2xl font-bold text-slate-900">{claim.label}</h1>
              <p className="mt-1 text-sm text-slate-600">
                Daily cap: <span className="font-mono font-semibold">{claim.dailyCapUsdc} USDC</span> · Status:{" "}
                <span className="font-semibold text-slate-900">{claim.status}</span>
              </p>
            </div>

            {claim.status === "PENDING_CLAIM" && (
              <div className="space-y-4">
                <div>
                  <label className="text-xs font-medium text-slate-600">Device label</label>
                  <input
                    value={deviceLabel}
                    onChange={(e) => setDeviceLabel(e.target.value)}
                    placeholder="Android Chrome"
                    className="mt-1 w-full rounded-xl border border-[#ddd9cf] px-3 py-2 text-sm outline-none focus:border-teal-700"
                  />
                </div>
                <button
                  type="button"
                  disabled={submitting}
                  onClick={handleCreatePasskey}
                  className="inline-flex w-full cursor-pointer items-center justify-center gap-2 rounded-xl bg-teal-700 px-4 py-3 text-sm font-semibold text-white transition hover:bg-teal-800 disabled:opacity-50"
                >
                  <Fingerprint className="h-4 w-4" />
                  Create WebAuthn Passkey
                </button>
                <button
                  type="button"
                  disabled={submitting}
                  onClick={handleDemoEd25519}
                  className="inline-flex w-full cursor-pointer items-center justify-center gap-2 rounded-xl border border-[#ddd9cf] bg-[#f5f4f0] px-4 py-2.5 text-sm font-medium text-slate-800 transition hover:bg-[#eceae3] disabled:opacity-50"
                >
                  <KeyRound className="h-4 w-4" />
                  Use Demo Ed25519 Spender Key
                </button>
                {error && <p className="text-xs font-medium text-rose-700">{error}</p>}
                <p className="text-xs text-slate-500">
                  This invite holds zero spending power until the Owner verifies your 4-digit SAS code and approves on-chain.
                </p>
              </div>
            )}

            {claim.status === "PENDING_APPROVAL" && (
              <div className="rounded-2xl border border-amber-300 bg-amber-50 p-5 text-center">
                <p className="text-xs font-semibold tracking-wider text-amber-800 uppercase">
                  Waiting for Owner Approval
                </p>
                <p className="mt-2 text-sm text-slate-700">
                  Share this 4-digit SAS verification code with the Owner:
                </p>
                <p className="mt-3 font-mono text-4xl font-bold tracking-[0.28em] text-slate-900">
                  {claim.sasCode}
                </p>
                <p className="mt-3 font-mono text-[11px] text-slate-500">
                  {claim.deviceLabel} · {claim.keyFingerprint}
                </p>
              </div>
            )}

            {claim.status === "APPROVED" && (
              <div className="space-y-2 rounded-2xl border border-teal-200 bg-teal-50 p-5 text-center">
                <CheckCircle2 className="mx-auto h-9 w-9 text-teal-700" />
                <h2 className="text-base font-semibold text-teal-950">Pass Approved &amp; Invite Burned</h2>
                <p className="text-sm text-teal-900">
                  Your device key is now authorized within {claim.dailyCapUsdc} USDC/day. This one-time invite link is permanently disabled.
                </p>
              </div>
            )}

            {(claim.status === "REJECTED" || claim.status === "EXPIRED") && (
              <div className="space-y-2 rounded-2xl border border-rose-200 bg-rose-50 p-5 text-center">
                <XCircle className="mx-auto h-9 w-9 text-rose-700" />
                <h2 className="text-base font-semibold text-rose-950">
                  Invite {claim.status === "REJECTED" ? "Rejected" : "Expired"}
                </h2>
                <p className="text-sm text-rose-900">
                  No on-chain permissions were granted. Ask the Owner for a new invite link.
                </p>
              </div>
            )}
          </div>
        ) : null}
      </div>
    </main>
  );
}
