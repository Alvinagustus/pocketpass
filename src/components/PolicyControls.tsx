"use client";

import { useState } from "react";
import { ChevronDown, ExternalLink, Loader2, ScrollText, ShieldCheck, Snowflake, Unlock } from "lucide-react";
import { getExplorerTxUrl, type AssetCode } from "@/lib/stellar-config";

interface PolicyControlsProps {
  asset: AssetCode;
  dailyCap: number;
  ruleActive?: boolean;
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
    <section className="panel flex flex-col gap-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="section-title">Pass controls</h2>
        {frozen || ruleActive === false ? (
          <span className="badge bg-sky-50 text-sky-900"><Snowflake size={15} /> Frozen</span>
        ) : ruleActive ? (
          <span className="badge bg-teal-50 text-teal-900"><ShieldCheck size={15} /> Active on Stellar</span>
        ) : null}
      </div>
      <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
        <span className="text-sm font-medium text-slate-600">Daily limit</span>
        <span className="font-mono font-semibold">{dailyCap} {asset}</span>
      </div>
      <p className="text-sm leading-relaxed text-slate-600">
        {frozen
          ? "Spending is paused. Unfreeze this pass to let the recipient spend again."
          : "Freeze this pass to stop spending. You can unfreeze it here at any time."}
      </p>
      <button
        type="button"
        disabled={!canFreezeOnChain || freezeBusy}
        onClick={frozen ? onUnfreezeOnChain : onFreezeOnChain}
        className={`action ${frozen ? "primary" : "bg-slate-900 text-white hover:bg-slate-800"}`}
      >
        {freezeBusy ? <Loader2 className="animate-spin" /> : frozen ? <Unlock /> : <Snowflake />}
        {frozen ? (freezeBusy ? "Unfreezing..." : "Unfreeze Pass") : (freezeBusy ? "Freezing..." : "Freeze Pass")}
      </button>
      {!canFreezeOnChain && <p className="text-sm text-slate-600">Only the issuing vault can change this pass.</p>}
      <div className="mt-auto flex flex-wrap items-center justify-between gap-x-4 border-t border-line pt-2">
        <button
          type="button"
          onClick={() => setShowAudit((prev) => !prev)}
          aria-expanded={showAudit}
          className="text-link text-slate-700"
        >
          <ScrollText size={16} /> Owner Audit
          <ChevronDown size={15} className={`transition-transform ${showAudit ? "rotate-180" : ""}`} />
        </button>
        {freezeTxHash && (
          <a href={getExplorerTxUrl(freezeTxHash)} target="_blank" rel="noreferrer" className="text-link">
            Freeze receipt <ExternalLink size={14} />
          </a>
        )}
      </div>
      {showAudit && (
        <pre className="rounded-xl bg-slate-900 p-4 font-mono text-xs leading-relaxed whitespace-pre-wrap text-slate-100">
          {JSON.stringify(auditSnapshot, null, 2)}
        </pre>
      )}
    </section>
  );
}
