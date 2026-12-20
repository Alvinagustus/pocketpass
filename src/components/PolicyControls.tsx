"use client";

import { useState } from "react";
import { Code2, RefreshCw, Snowflake, Unlock } from "lucide-react";
import { STELLAR_CONFIG } from "@/lib/stellar-config";
import type { ContextRuleAuditSnapshot } from "@/lib/smart-account";

interface PolicyControlsProps {
  dailyCapUsdc: number;
  frozen: boolean;
  expiryHours: number;
  auditSnapshot: ContextRuleAuditSnapshot;
  onCapChange: (cap: number) => void;
  onToggleFreeze: () => void;
  onRenewExpiry: () => void;
}

export function PolicyControls({
  dailyCapUsdc,
  frozen,
  expiryHours,
  auditSnapshot,
  onCapChange,
  onToggleFreeze,
  onRenewExpiry,
}: PolicyControlsProps) {
  const [showAudit, setShowAudit] = useState(false);

  return (
    <div className="rounded-2xl border border-[#ddd9cf] bg-white p-5 shadow-xs">
      <div className="flex items-center justify-between gap-3">
        <h3 className="text-sm font-semibold text-slate-900">Owner Policy Controls</h3>
        <button
          type="button"
          onClick={() => setShowAudit((prev) => !prev)}
          className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-[#ddd9cf] px-2.5 py-1 text-xs font-medium text-slate-700 transition hover:bg-slate-50"
        >
          <Code2 className="h-3.5 w-3.5" />
          {showAudit ? "Hide Audit" : "Owner Audit"}
        </button>
      </div>

      <div className="mt-4">
        <div className="flex items-center justify-between text-sm">
          <label htmlFor="cap-slider" className="text-slate-600">
            Daily USDC cap
          </label>
          <span className="font-mono font-semibold text-slate-900">
            {dailyCapUsdc} USDC
          </span>
        </div>
        <input
          id="cap-slider"
          type="range"
          min={STELLAR_CONFIG.defaults.minPassCapUsdc}
          max={STELLAR_CONFIG.defaults.maxPassCapUsdc}
          step={5}
          value={dailyCapUsdc}
          onChange={(e) => onCapChange(Number(e.target.value))}
          className="mt-2 h-2 w-full cursor-pointer accent-teal-700"
        />
        <div className="mt-1 flex justify-between text-[11px] text-slate-500">
          <span>{STELLAR_CONFIG.defaults.minPassCapUsdc} USDC</span>
          <span>{STELLAR_CONFIG.defaults.ledgersPerDay.toLocaleString()} ledgers/day</span>
          <span>{STELLAR_CONFIG.defaults.maxPassCapUsdc} USDC</span>
        </div>
      </div>

      <div className="mt-5 flex flex-wrap gap-2.5">
        <button
          type="button"
          onClick={onToggleFreeze}
          className={`inline-flex cursor-pointer items-center gap-1.5 rounded-xl px-4 py-2 text-sm font-semibold transition ${
            frozen
              ? "bg-teal-700 text-white hover:bg-teal-800"
              : "bg-slate-900 text-white hover:bg-slate-800"
          }`}
        >
          {frozen ? (
            <>
              <Unlock className="h-4 w-4" /> Unfreeze Pass
            </>
          ) : (
            <>
              <Snowflake className="h-4 w-4" /> Freeze Pass
            </>
          )}
        </button>
        <button
          type="button"
          onClick={onRenewExpiry}
          className="inline-flex cursor-pointer items-center gap-1.5 rounded-xl border border-[#ddd9cf] bg-[#f5f4f0] px-4 py-2 text-sm font-medium text-slate-800 transition hover:bg-[#eceae3]"
        >
          <RefreshCw className="h-4 w-4" /> Renew ({expiryHours}h)
        </button>
      </div>

      {showAudit && (
        <pre className="mt-4 overflow-x-auto rounded-xl bg-[#111318] p-4 font-mono text-xs leading-relaxed text-slate-200">
          {JSON.stringify(auditSnapshot, null, 2)}
        </pre>
      )}
    </div>
  );
}
