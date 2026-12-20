"use client";

import { useState } from "react";
import { Code2, ExternalLink, Loader2, ShieldCheck, Snowflake, Unlock } from "lucide-react";
import { STELLAR_CONFIG, getExplorerTxUrl, type AssetCode } from "@/lib/stellar-config";

interface PolicyControlsProps {
  asset: AssetCode;
  dailyCap: number;
  ruleId: number | null;
  ruleActive: boolean;
  frozen: boolean;
  freezeBusy: boolean;
  freezeTxHash?: string;
  auditSnapshot: Record<string, unknown>;
  canFreezeOnChain: boolean;
  onFreezeOnChain: () => void;
  onUnfreezeOnChain: () => void;
}

export function PolicyControls({
  asset,
  dailyCap,
  ruleId,
  ruleActive,
  frozen,
  freezeBusy,
  freezeTxHash,
  auditSnapshot,
  canFreezeOnChain,
  onFreezeOnChain,
  onUnfreezeOnChain,
}: PolicyControlsProps) {
  const [showAudit, setShowAudit] = useState(false);

  return (
    <div className="rounded-2xl border border-[#ddd9cf] bg-white p-5 shadow-xs">
      <div className="flex items-center justify-between gap-3">
        <div>
          <h3 className="text-sm font-semibold text-slate-900">On-Chain Policy Controls</h3>
          <p className="text-xs text-slate-500">
            Rule #{ruleId ?? "none"} · {dailyCap} {asset}/day ·{" "}
            {STELLAR_CONFIG.defaults.ledgersPerDay.toLocaleString()} ledgers/period
          </p>
        </div>
        <button
          type="button"
          onClick={() => setShowAudit((prev) => !prev)}
          className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-[#ddd9cf] px-2.5 py-1 text-xs font-medium text-slate-700 transition hover:bg-slate-50"
        >
          <Code2 className="h-3.5 w-3.5" />
          {showAudit ? "Hide Audit" : "Owner Audit"}
        </button>
      </div>

      <div className="mt-4 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[#eceae3] bg-[#faf9f6] p-3">
        <div className="flex items-center gap-2 text-xs font-semibold">
          {ruleActive && !frozen ? (
            <>
              <ShieldCheck className="h-4 w-4 text-teal-700" />
              <span className="text-teal-900">Active On-Chain ContextRule</span>
            </>
          ) : (
            <>
              <Snowflake className="h-4 w-4 text-rose-700" />
              <span className="text-rose-900">Revoked / Frozen On-Chain</span>
            </>
          )}
        </div>

        {freezeTxHash && (
          <a
            href={getExplorerTxUrl(freezeTxHash)}
            target="_blank"
            rel="noreferrer"
            className="inline-flex items-center gap-1 text-[11px] font-medium text-rose-700 underline hover:text-rose-900"
          >
            Freeze TX <ExternalLink className="h-3 w-3" />
          </a>
        )}
      </div>

      <div className="mt-4 flex flex-wrap items-center gap-2.5">
        {frozen ? (
          <button
            type="button"
            disabled={!canFreezeOnChain || freezeBusy}
            onClick={onUnfreezeOnChain}
            className="inline-flex cursor-pointer items-center gap-1.5 rounded-xl bg-teal-700 px-4 py-2 text-sm font-semibold text-white transition hover:bg-teal-800 disabled:cursor-not-allowed disabled:opacity-50"
          >
            {freezeBusy ? (
              <Loader2 className="h-4 w-4 animate-spin" />
            ) : (
              <Unlock className="h-4 w-4" />
            )}
            {freezeBusy ? "Re-adding Rule..." : "Unfreeze Pass (add_context_rule)"}
          </button>
        ) : (
          <button
            type="button"
            disabled={!canFreezeOnChain || freezeBusy}
            onClick={onFreezeOnChain}
            className="inline-flex cursor-pointer items-center gap-1.5 rounded-xl bg-slate-900 px-4 py-2 text-sm font-semibold text-white transition hover:bg-slate-800 disabled:cursor-not-allowed disabled:opacity-50"
          >
            {freezeBusy ? (
              <Loader2 className="h-4 w-4 animate-spin" />
            ) : (
              <Snowflake className="h-4 w-4" />
            )}
            {freezeBusy ? "Revoking Rule..." : "Freeze Pass (remove_context_rule)"}
          </button>
        )}
        {!canFreezeOnChain && (
          <span className="text-xs text-slate-500">
            Select a pass issued by your connected Owner Vault to freeze or unfreeze it on-chain.
          </span>
        )}
      </div>

      {showAudit && (
        <pre className="mt-4 overflow-x-auto rounded-xl bg-[#111318] p-4 font-mono text-xs leading-relaxed text-slate-200">
          {JSON.stringify(auditSnapshot, null, 2)}
        </pre>
      )}
    </div>
  );
}
