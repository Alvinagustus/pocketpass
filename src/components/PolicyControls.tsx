"use client";

import { useState } from "react";
import { Check, ChevronDown, Copy, ExternalLink, Loader2, ScrollText, ShieldCheck, Snowflake, Trash2, Unlock } from "lucide-react";
import { STELLAR_CONFIG, getExplorerTxUrl, type AssetCode } from "@/lib/stellar-config";

interface PolicyControlsProps {
  asset: AssetCode;
  dailyCap: number;
  ruleActive?: boolean;
  frozen: boolean;
  freezeBusy: boolean;
  limitBusy?: boolean;
  deleteBusy?: boolean;
  freezeTxHash?: string;
  auditSnapshot: Record<string, unknown>;
  canFreezeOnChain: boolean;
  canUpdateLimit?: boolean;
  muxedTopUpAddress?: string;
  onFreezeOnChain: () => void;
  onUnfreezeOnChain: () => void;
  onUpdateLimit?: (newCap: number) => void;
  onDeletePass?: () => void;
}

export function PolicyControls({
  asset,
  dailyCap,
  ruleActive,
  frozen,
  freezeBusy,
  limitBusy = false,
  deleteBusy = false,
  freezeTxHash,
  auditSnapshot,
  canFreezeOnChain,
  canUpdateLimit = false,
  muxedTopUpAddress,
  onFreezeOnChain,
  onUnfreezeOnChain,
  onUpdateLimit,
  onDeletePass,
}: PolicyControlsProps) {
  const [showAudit, setShowAudit] = useState(false);
  const [limitInput, setLimitInput] = useState(String(dailyCap));
  const [prevDailyCap, setPrevDailyCap] = useState(dailyCap);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [copiedMux, setCopiedMux] = useState(false);

  if (prevDailyCap !== dailyCap) {
    setPrevDailyCap(dailyCap);
    setLimitInput(String(dailyCap));
    setConfirmDelete(false);
  }

  const parsedLimit = Number(limitInput);
  const validLimit =
    Number.isFinite(parsedLimit) &&
    parsedLimit >= STELLAR_CONFIG.defaults.minPassCapUsdc &&
    parsedLimit <= STELLAR_CONFIG.defaults.maxPassCapUsdc &&
    parsedLimit !== dailyCap;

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
      {muxedTopUpAddress && (
        <div className="flex items-center justify-between gap-2 rounded-xl border border-teal-200/80 bg-teal-50/60 px-3 py-2 text-xs">
          <div className="min-w-0">
            <p className="font-semibold text-teal-950">Refund / Fund Vault (Protocol 30 CAP-84)</p>
            <p className="truncate font-mono text-teal-800">{muxedTopUpAddress}</p>
            <p className="mt-0.5 text-[11px] text-teal-900/80">
              Routes XLM/USDC into your vault tagged to this pass (no memo needed).
            </p>
          </div>
          <button
            type="button"
            aria-label="Copy muxed pass address"
            onClick={() => {
              navigator.clipboard?.writeText(muxedTopUpAddress).catch(() => {});
              setCopiedMux(true);
              setTimeout(() => setCopiedMux(false), 1800);
            }}
            className="text-link shrink-0 text-teal-900"
          >
            {copiedMux ? <Check size={14} /> : <Copy size={14} />}
            {copiedMux ? "Copied" : "Copy"}
          </button>
        </div>
      )}
      {canUpdateLimit && onUpdateLimit && (
        <div className="grid grid-cols-[minmax(0,1fr)_auto] gap-2">
          <input
            aria-label={`New daily ${asset} limit`}
            type="number"
            inputMode="decimal"
            step="0.5"
            min={STELLAR_CONFIG.defaults.minPassCapUsdc}
            max={STELLAR_CONFIG.defaults.maxPassCapUsdc}
            value={limitInput}
            onChange={(e) => setLimitInput(e.target.value)}
            className="control font-mono"
          />
          <button
            type="button"
            disabled={!validLimit || limitBusy || freezeBusy || deleteBusy}
            onClick={() => onUpdateLimit(parsedLimit)}
            className="action secondary"
          >
            {limitBusy ? <Loader2 className="animate-spin" /> : null}
            {limitBusy ? "Saving..." : "Update limit"}
          </button>
        </div>
      )}
      <p className="text-sm leading-relaxed text-slate-600">
        {frozen
          ? "Spending is paused. Unfreeze this pass to let the recipient spend again."
          : "Freeze this pass to stop spending. You can unfreeze it here at any time."}
      </p>
      <button
        type="button"
        disabled={!canFreezeOnChain || freezeBusy || limitBusy || deleteBusy}
        onClick={frozen ? onUnfreezeOnChain : onFreezeOnChain}
        className={`action ${frozen ? "primary" : "bg-slate-900 text-white hover:bg-slate-800"}`}
      >
        {freezeBusy ? <Loader2 className="animate-spin" /> : frozen ? <Unlock /> : <Snowflake />}
        {frozen ? (freezeBusy ? "Unfreezing..." : "Unfreeze Pass") : (freezeBusy ? "Freezing..." : "Freeze Pass")}
      </button>
      {canFreezeOnChain && onDeletePass && (
        confirmDelete ? (
          <div className="flex flex-wrap items-center gap-2 rounded-xl border border-rose-200 bg-rose-50 p-3">
            <p className="w-full text-xs font-medium text-rose-900">
              Permanently revoke this pass on-chain? The recipient will no longer be able to spend.
            </p>
            <button
              type="button"
              disabled={deleteBusy}
              onClick={() => {
                onDeletePass();
              }}
              className="action grow bg-rose-700 text-white hover:bg-rose-800"
            >
              {deleteBusy ? <Loader2 className="animate-spin" /> : <Trash2 />}
              {deleteBusy ? "Deleting..." : "Confirm delete"}
            </button>
            <button
              type="button"
              disabled={deleteBusy}
              onClick={() => setConfirmDelete(false)}
              className="action secondary"
            >
              Cancel
            </button>
          </div>
        ) : (
          <button
            type="button"
            disabled={freezeBusy || limitBusy || deleteBusy}
            onClick={() => setConfirmDelete(true)}
            className="text-link self-start text-rose-700 hover:text-rose-900"
          >
            <Trash2 size={15} /> Delete pass
          </button>
        )
      )}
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
