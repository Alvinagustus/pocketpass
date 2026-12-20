"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import {
  Copy,
  ExternalLink,
  Plus,
  RefreshCw,
  Send,
  Shield,
  ShieldAlert,
  Sparkles,
} from "lucide-react";
import { TactileCard } from "@/components/TactileCard";
import { ApprovalBanner } from "@/components/ApprovalBanner";
import { PolicyControls } from "@/components/PolicyControls";
import { ActivityLog, type ActivityEntry } from "@/components/ActivityLog";
import { decodePolicyError, isValidStellarDestination } from "@/lib/policies";
import { parseSep7PayUri } from "@/lib/sep7";
import { buildAuditSnapshot } from "@/lib/smart-account";
import { STELLAR_CONFIG, getExplorerContractUrl, getExplorerTxUrl } from "@/lib/stellar-config";
import testnetManifest from "../../deployments/testnet.json";
import type { ClaimRecord } from "@/lib/claims";

type ActiveTab = "owner" | "spender";

interface LiveChainState {
  source: string;
  asset: string;
  contractId: string;
  ruleId: number;
  latestLedger: number;
  balanceXlm: number;
  spendingLimitXlm: number;
  spentXlm: number;
  remainingXlm: number;
  periodLedgers: number;
  history: Array<{ amountXlm: number; ledgerSequence: number }>;
}

export default function CardStudioPage() {
  const [tab, setTab] = useState<ActiveTab>("owner");
  const [label, setLabel] = useState("Ibu's Weekly Allowance");
  const [dailyCapUsdc, setDailyCapUsdc] = useState(50);
  const [spentUsdc, setSpentUsdc] = useState(0);
  const [frozen, setFrozen] = useState(false);
  const [expiryHours, setExpiryHours] = useState(24);
  const [feedback, setFeedback] = useState<"idle" | "approved" | "rejected">("idle");
  const [entries, setEntries] = useState<ActivityEntry[]>([]);

  const [destination, setDestination] = useState<string>(STELLAR_CONFIG.contracts.usdcIssuer);
  const [amountInput, setAmountInput] = useState("20");
  const [sep7Input, setSep7Input] = useState("");
  const [inputNotice, setInputNotice] = useState<string | null>(null);

  const [claims, setClaims] = useState<ClaimRecord[]>([]);
  const [busyClaimId, setBusyClaimId] = useState<string | null>(null);
  const [newPassOpen, setNewPassOpen] = useState(false);
  const [newPassLabel, setNewPassLabel] = useState("Travel Phone");
  const [newPassCap, setNewPassCap] = useState(40);
  const [latestInvite, setLatestInvite] = useState<{ id: string; url: string } | null>(null);
  const [copiedInvite, setCopiedInvite] = useState(false);
  const [liveChain, setLiveChain] = useState<LiveChainState | null>(null);
  const [loadingChain, setLoadingChain] = useState(false);
  const [chainError, setChainError] = useState<string | null>(null);

  const loadClaims = useCallback(async () => {
    try {
      const res = await fetch("/api/claims", { cache: "no-store" });
      if (!res.ok) return;
      const data = (await res.json()) as { claims?: ClaimRecord[] };
      if (Array.isArray(data.claims)) {
        setClaims(data.claims);
      }
    } catch {
      // Ignore transient poll errors
    }
  }, []);

  const loadLiveChainState = useCallback(async () => {
    setLoadingChain(true);
    setChainError(null);
    try {
      const res = await fetch("/api/account/state", { cache: "no-store" });
      const data = (await res.json()) as LiveChainState & { success?: boolean; error?: string };
      if (!res.ok || !data.success) {
        setChainError(data.error ?? "Failed to load on-chain state.");
        return;
      }
      setLiveChain(data);
    } catch {
      setChainError("Could not reach Stellar Testnet RPC.");
    } finally {
      setLoadingChain(false);
    }
  }, []);

  useEffect(() => {
    loadClaims();
    loadLiveChainState();
    const timer = setInterval(loadClaims, 5000);
    return () => clearInterval(timer);
  }, [loadClaims, loadLiveChainState]);

  function triggerFeedback(state: "approved" | "rejected") {
    setFeedback(state);
    setTimeout(() => setFeedback("idle"), 850);
  }

  function handleSpend(amount: number) {
    setInputNotice(null);
    if (!isValidStellarDestination(destination)) {
      setInputNotice("Destination must be a valid Stellar G... or C... address.");
      return;
    }
    if (!Number.isFinite(amount) || amount <= 0) {
      setInputNotice("Amount must be greater than zero USDC.");
      return;
    }

    const nowLabel = new Date().toLocaleTimeString([], {
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
    });

    if (frozen) {
      triggerFeedback("rejected");
      setEntries((prev) => [
        {
          id: crypto.randomUUID(),
          timestamp: nowLabel,
          status: "rejected",
          amountUsdc: amount,
          destination,
          detail: "Pass is frozen by Owner (ContextRule revoked).",
        },
        ...prev,
      ]);
      return;
    }

    if (spentUsdc + amount > dailyCapUsdc) {
      const decoded = decodePolicyError(3221);
      triggerFeedback("rejected");
      setEntries((prev) => [
        {
          id: crypto.randomUUID(),
          timestamp: nowLabel,
          status: "rejected",
          amountUsdc: amount,
          destination,
          detail: `${decoded?.contractCode ?? 3221} (${decoded?.contractErrorName ?? "SpendingLimitExceeded"}): ${decoded?.message ?? "Exceeds daily spending limit."}`,
        },
        ...prev,
      ]);
      return;
    }

    setSpentUsdc((prev) => Number((prev + amount).toFixed(2)));
    triggerFeedback("approved");
    setEntries((prev) => [
      {
        id: crypto.randomUUID(),
        timestamp: nowLabel,
        status: "approved",
        amountUsdc: amount,
        destination,
        detail: "Simulated gasless USDC spend within on-chain cap (0 XLM gas).",
      },
      ...prev,
    ]);
  }

  function handleApplySep7() {
    try {
      const parsed = parseSep7PayUri(sep7Input);
      setDestination(parsed.destination);
      if (parsed.amount) setAmountInput(parsed.amount);
      setInputNotice(`Loaded SEP-7 payment${parsed.memo ? ` (${parsed.memo})` : ""}.`);
    } catch (err) {
      setInputNotice(err instanceof Error ? err.message : "Invalid SEP-7 URI.");
    }
  }

  async function handleCreateInvite() {
    try {
      const res = await fetch("/api/claims", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          label: newPassLabel,
          dailyCapUsdc: newPassCap,
          validUntilLedgersFromNow: STELLAR_CONFIG.defaults.ledgersPerDay,
        }),
      });
      const data = (await res.json()) as { id?: string; url?: string; error?: string };
      if (!res.ok || !data.id) {
        setInputNotice(data.error ?? "Failed to create invite.");
        return;
      }
      setLatestInvite({ id: data.id, url: data.url ?? `/pass/${data.id}` });
      await loadClaims();
    } catch {
      setInputNotice("Network error while creating pass invite.");
    }
  }

  async function handleApproveClaim(claim: ClaimRecord) {
    setBusyClaimId(claim.id);
    try {
      const res = await fetch(`/api/claims/${encodeURIComponent(claim.id)}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "approve", contextRuleId: 1 }),
      });
      if (res.ok) {
        setLabel(claim.label);
        setDailyCapUsdc(claim.dailyCapUsdc);
        setSpentUsdc(0);
        setFrozen(false);
        setNewPassOpen(false);
        setLatestInvite(null);
        triggerFeedback("approved");
      }
      await loadClaims();
    } finally {
      setBusyClaimId(null);
    }
  }

  async function handleRejectClaim(claim: ClaimRecord) {
    setBusyClaimId(claim.id);
    try {
      await fetch(`/api/claims/${encodeURIComponent(claim.id)}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "reject" }),
      });
      await loadClaims();
    } finally {
      setBusyClaimId(null);
    }
  }

  const auditSnapshot = buildAuditSnapshot({
    contractId: STELLAR_CONFIG.contracts.spendingLimit,
    contextRuleId: 1,
    label,
    dailyCapUsdc,
  });

  const overLimitAmount = Math.max(dailyCapUsdc + 10, 60);

  return (
    <main className="mx-auto min-h-screen max-w-5xl px-4 py-8 sm:px-6 lg:py-10">
      <header className="flex flex-wrap items-center justify-between gap-4 border-b border-[#ddd9cf] pb-5">
        <div className="flex items-center gap-3">
          <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-[#111318] text-white">
            <Shield className="h-5 w-5 text-teal-400" />
          </div>
          <div>
            <h1 className="text-xl font-bold tracking-tight text-slate-900">PocketPass</h1>
            <p className="text-xs text-slate-600">
              Capped, auto-expiring passkey spending passes on Stellar Testnet
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <a
            href={getExplorerContractUrl(STELLAR_CONFIG.contracts.spendingLimit)}
            target="_blank"
            rel="noreferrer"
            className="inline-flex items-center gap-1 rounded-xl border border-[#ddd9cf] bg-white px-3 py-2 text-xs font-medium text-slate-700 transition hover:bg-slate-50"
          >
            OZ v0.8 SpendingLimit <ExternalLink className="h-3.5 w-3.5" />
          </a>
          <button
            type="button"
            onClick={() => {
              setNewPassOpen((v) => !v);
              setLatestInvite(null);
            }}
            className="inline-flex cursor-pointer items-center gap-1.5 rounded-xl bg-[#111318] px-4 py-2 text-sm font-semibold text-white transition hover:bg-slate-800"
          >
            <Plus className="h-4 w-4" /> New Pass Invite
          </button>
        </div>
      </header>

      {newPassOpen && (
        <section className="mt-6 rounded-2xl border border-[#ddd9cf] bg-white p-5 shadow-xs">
          <div className="flex flex-wrap items-end justify-between gap-4">
            <div className="grid flex-1 gap-3 sm:grid-cols-2">
              <div>
                <label className="text-xs font-medium text-slate-600">Pass label</label>
                <input
                  value={newPassLabel}
                  onChange={(e) => setNewPassLabel(e.target.value)}
                  placeholder="Travel Phone"
                  className="mt-1 w-full rounded-xl border border-[#ddd9cf] px-3 py-2 text-sm outline-none focus:border-teal-700"
                />
              </div>
              <div>
                <label className="text-xs font-medium text-slate-600">Daily cap (USDC)</label>
                <input
                  type="number"
                  min={10}
                  max={250}
                  value={newPassCap}
                  onChange={(e) => setNewPassCap(Number(e.target.value))}
                  className="mt-1 w-full rounded-xl border border-[#ddd9cf] px-3 py-2 font-mono text-sm outline-none focus:border-teal-700"
                />
              </div>
            </div>
            <button
              type="button"
              onClick={handleCreateInvite}
              className="cursor-pointer rounded-xl bg-teal-700 px-5 py-2.5 text-sm font-semibold text-white transition hover:bg-teal-800"
            >
              Generate 2-Step Link
            </button>
          </div>

          {latestInvite && (
            <div className="mt-4 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-teal-200 bg-teal-50 p-3">
              <div className="min-w-0 flex-1">
                <p className="text-xs font-semibold text-teal-900">
                  Zero-trust invite ready (15 min TTL, no spending power until approved)
                </p>
                <p className="truncate font-mono text-xs text-teal-800">{latestInvite.url}</p>
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => {
                    navigator.clipboard?.writeText(latestInvite.url);
                    setCopiedInvite(true);
                    setTimeout(() => setCopiedInvite(false), 1500);
                  }}
                  className="inline-flex cursor-pointer items-center gap-1 rounded-lg border border-teal-300 bg-white px-3 py-1.5 text-xs font-medium text-teal-900 hover:bg-teal-100"
                >
                  <Copy className="h-3.5 w-3.5" /> {copiedInvite ? "Copied" : "Copy"}
                </button>
                <Link
                  href={`/pass/${latestInvite.id}`}
                  className="inline-flex items-center gap-1 rounded-lg bg-teal-700 px-3 py-1.5 text-xs font-semibold text-white hover:bg-teal-800"
                >
                  Open Claim Page
                </Link>
              </div>
            </div>
          )}
        </section>
      )}

      <div className="mt-6">
        <ApprovalBanner
          claims={claims}
          busyId={busyClaimId}
          onApprove={handleApproveClaim}
          onReject={handleRejectClaim}
        />
      </div>

      <div className="mt-6 inline-flex rounded-xl border border-[#ddd9cf] bg-[#eceae3] p-1">
        <button
          type="button"
          onClick={() => setTab("owner")}
          className={`cursor-pointer rounded-lg px-4 py-1.5 text-sm font-semibold transition ${
            tab === "owner" ? "bg-white text-slate-900 shadow-xs" : "text-slate-600"
          }`}
        >
          Owner Console
        </button>
        <button
          type="button"
          onClick={() => setTab("spender")}
          className={`cursor-pointer rounded-lg px-4 py-1.5 text-sm font-semibold transition ${
            tab === "spender" ? "bg-white text-slate-900 shadow-xs" : "text-slate-600"
          }`}
        >
          Spender View
        </button>
      </div>

      <section className="mt-5 grid gap-6 lg:grid-cols-12">
        <div className="space-y-5 lg:col-span-6">
          <TactileCard
            label={label}
            holderRole={tab === "owner" ? "Owner Vault" : "Spender Pass"}
            spentUsdc={spentUsdc}
            dailyCapUsdc={dailyCapUsdc}
            frozen={frozen}
            expiryLabel={`${expiryHours}h`}
            contractShort="CC3CEY...YPA5"
            feedback={feedback}
          />

          <div className="rounded-2xl border border-[#ddd9cf] bg-white p-5 shadow-xs">
            <div className="flex items-center gap-2 text-xs font-semibold text-teal-800 uppercase">
              <Sparkles className="h-3.5 w-3.5" /> 15-Second Adversarial Proof
            </div>
            <p className="mt-1.5 text-sm text-slate-600">
              Test the on-chain SpendingLimit rule directly: try exceeding the daily cap, then send within limit.
            </p>
            <div className="mt-4 flex flex-wrap gap-2.5">
              <button
                type="button"
                onClick={() => handleSpend(overLimitAmount)}
                className="inline-flex cursor-pointer items-center gap-1.5 rounded-xl bg-rose-700 px-4 py-2 text-sm font-semibold text-white transition hover:bg-rose-800"
              >
                <ShieldAlert className="h-4 w-4" />
                Try {overLimitAmount} USDC (Over-limit)
              </button>
              <button
                type="button"
                onClick={() => handleSpend(20)}
                className="inline-flex cursor-pointer items-center gap-1.5 rounded-xl bg-teal-700 px-4 py-2 text-sm font-semibold text-white transition hover:bg-teal-800"
              >
                <Send className="h-4 w-4" />
                Send 20 USDC
              </button>
            </div>
          </div>
        </div>

        <div className="space-y-5 lg:col-span-6">
          {tab === "owner" ? (
            <PolicyControls
              dailyCapUsdc={dailyCapUsdc}
              frozen={frozen}
              expiryHours={expiryHours}
              auditSnapshot={auditSnapshot}
              onCapChange={(cap) => {
                setDailyCapUsdc(cap);
                if (spentUsdc > cap) setSpentUsdc(cap);
              }}
              onToggleFreeze={() => setFrozen((prev) => !prev)}
              onRenewExpiry={() => setExpiryHours(24)}
            />
          ) : (
            <div className="rounded-2xl border border-[#ddd9cf] bg-white p-5 shadow-xs">
              <h3 className="text-sm font-semibold text-slate-900">
                Send Stellar USDC (0 XLM gas)
              </h3>
              <div className="mt-4 space-y-3">
                <div>
                  <label className="text-xs font-medium text-slate-600">
                    Destination (G... / C...)
                  </label>
                  <input
                    value={destination}
                    onChange={(e) => setDestination(e.target.value)}
                    className="mt-1 w-full rounded-xl border border-[#ddd9cf] px-3 py-2 font-mono text-xs outline-none focus:border-teal-700"
                  />
                </div>
                <div>
                  <label className="text-xs font-medium text-slate-600">Amount (USDC)</label>
                  <input
                    type="number"
                    min={0.1}
                    step={0.1}
                    value={amountInput}
                    onChange={(e) => setAmountInput(e.target.value)}
                    className="mt-1 w-full rounded-xl border border-[#ddd9cf] px-3 py-2 font-mono text-sm outline-none focus:border-teal-700"
                  />
                </div>
                <div>
                  <label className="text-xs font-medium text-slate-600">
                    Optional SEP-7 QR / URI (web+stellar:pay?...)
                  </label>
                  <div className="mt-1 flex gap-2">
                    <input
                      value={sep7Input}
                      onChange={(e) => setSep7Input(e.target.value)}
                      placeholder="web+stellar:pay?destination=G...&amount=15"
                      className="flex-1 rounded-xl border border-[#ddd9cf] px-3 py-2 font-mono text-xs outline-none focus:border-teal-700"
                    />
                    <button
                      type="button"
                      onClick={handleApplySep7}
                      className="cursor-pointer rounded-xl border border-[#ddd9cf] bg-[#f5f4f0] px-3 py-2 text-xs font-semibold text-slate-800 hover:bg-[#eceae3]"
                    >
                      Parse
                    </button>
                  </div>
                </div>

                {inputNotice && (
                  <p className="text-xs font-medium text-amber-800">{inputNotice}</p>
                )}

                <button
                  type="button"
                  onClick={() => handleSpend(Number(amountInput))}
                  className="inline-flex w-full cursor-pointer items-center justify-center gap-1.5 rounded-xl bg-teal-700 px-4 py-2.5 text-sm font-semibold text-white transition hover:bg-teal-800"
                >
                  <Send className="h-4 w-4" /> Send {amountInput || "0"} USDC
                </button>
              </div>
            </div>
          )}

          <ActivityLog entries={entries} />
        </div>
      </section>


      <section className="mt-8 rounded-2xl border border-[#ddd9cf] bg-white p-5 shadow-xs">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-sm font-semibold text-slate-900">
            Verified On-Chain Testnet Proof (Smart Account v0.8.0)
          </h2>
          <div className="flex items-center gap-2">
            <span className="rounded-full bg-teal-50 px-2.5 py-0.5 text-[11px] font-medium text-teal-800 ring-1 ring-teal-200">
              {liveChain ? `Live RPC · Ledger #${liveChain.latestLedger.toLocaleString()}` : "Loading Soroban RPC..."}
            </span>
            <button
              type="button"
              onClick={loadLiveChainState}
              disabled={loadingChain}
              className="inline-flex cursor-pointer items-center gap-1 rounded-lg border border-[#ddd9cf] px-2.5 py-1 text-[11px] font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50"
            >
              <RefreshCw className={`h-3 w-3 ${loadingChain ? "animate-spin" : ""}`} /> Refresh On-Chain
            </button>
          </div>
        </div>

        {chainError && (
          <p className="mt-2 text-xs font-medium text-rose-700">{chainError}</p>
        )}

        {liveChain && (
          <div className="mt-3 grid gap-3 sm:grid-cols-4">
            <div className="rounded-xl border border-[#eceae3] bg-[#f5f4f0] p-3">
              <p className="text-[11px] text-slate-500">Live Vault Balance</p>
              <p className="mt-0.5 font-mono text-lg font-bold text-slate-900">
                {liveChain.balanceXlm} XLM
              </p>
            </div>
            <div className="rounded-xl border border-[#eceae3] bg-[#f5f4f0] p-3">
              <p className="text-[11px] text-slate-500">On-Chain Daily Cap</p>
              <p className="mt-0.5 font-mono text-lg font-bold text-slate-900">
                {liveChain.spendingLimitXlm} XLM
              </p>
            </div>
            <div className="rounded-xl border border-[#eceae3] bg-[#f5f4f0] p-3">
              <p className="text-[11px] text-slate-500">Spent On-Chain</p>
              <p className="mt-0.5 font-mono text-lg font-bold text-slate-900">
                {liveChain.spentXlm} / {liveChain.spendingLimitXlm} XLM
              </p>
            </div>
            <div className="rounded-xl border border-teal-200 bg-teal-50 p-3">
              <p className="text-[11px] text-teal-800">Remaining Cap</p>
              <p className="mt-0.5 font-mono text-lg font-bold text-teal-900">
                {liveChain.remainingXlm} XLM
              </p>
            </div>
          </div>
        )}

        {liveChain && liveChain.history.length > 0 && (
          <p className="mt-2 font-mono text-[11px] text-slate-600">
            On-chain spending_history:{" "}
            {liveChain.history
              .map((h) => `${h.amountXlm} XLM @ ledger #${h.ledgerSequence}`)
              .join(", ")}
          </p>
        )}
        <div className="mt-3 flex flex-wrap gap-2 text-xs">
          {testnetManifest.demoSmartAccountId && (
            <a
              href={getExplorerContractUrl(testnetManifest.demoSmartAccountId)}
              target="_blank"
              rel="noreferrer"
              className="inline-flex items-center gap-1 rounded-lg border border-[#ddd9cf] bg-[#f5f4f0] px-3 py-1.5 font-mono text-slate-800 hover:bg-[#eceae3]"
            >
              Account {testnetManifest.demoSmartAccountId.slice(0, 6)}...{testnetManifest.demoSmartAccountId.slice(-4)}
              <ExternalLink className="h-3 w-3" />
            </a>
          )}
          {testnetManifest.txHashes.deploy && (
            <a
              href={getExplorerTxUrl(testnetManifest.txHashes.deploy)}
              target="_blank"
              rel="noreferrer"
              className="inline-flex items-center gap-1 rounded-lg border border-[#ddd9cf] px-3 py-1.5 text-slate-700 hover:bg-slate-50"
            >
              Deploy TX <ExternalLink className="h-3 w-3" />
            </a>
          )}
          {testnetManifest.txHashes.addSpendingLimitRule && (
            <a
              href={getExplorerTxUrl(testnetManifest.txHashes.addSpendingLimitRule)}
              target="_blank"
              rel="noreferrer"
              className="inline-flex items-center gap-1 rounded-lg border border-[#ddd9cf] px-3 py-1.5 text-slate-700 hover:bg-slate-50"
            >
              Add Rule TX <ExternalLink className="h-3 w-3" />
            </a>
          )}
          {testnetManifest.txHashes.approvedSpend && (
            <a
              href={getExplorerTxUrl(testnetManifest.txHashes.approvedSpend)}
              target="_blank"
              rel="noreferrer"
              className="inline-flex items-center gap-1 rounded-lg border border-teal-200 bg-teal-50 px-3 py-1.5 font-medium text-teal-900 hover:bg-teal-100"
            >
              Valid Spend TX (2 XLM) <ExternalLink className="h-3 w-3" />
            </a>
          )}
        </div>
        <p className="mt-2.5 text-[11px] text-slate-500">
          Note: Interactive spend buttons above simulate policy enforcement locally for instant demo feedback. The linked transactions above are real on-chain Testnet executions using Native XLM SAC (since Friendbot funds XLM rather than Circle Testnet USDC).
        </p>
      </section>

      <footer className="mt-8 border-t border-[#ddd9cf] pt-4 text-xs text-slate-500">
        Honest boundary: PocketPass pays Stellar Testnet USDC (G... / C... and SEP-7 URIs) only, not Visa/Mastercard. Private keys never leave authenticators; relayer keys remain server-side in /api/relay.
      </footer>
    </main>
  );
}
