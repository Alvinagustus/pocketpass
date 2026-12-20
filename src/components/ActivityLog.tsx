"use client";

import { ArrowUpRight, CheckCircle2, History, Snowflake, XCircle } from "lucide-react";
import { getExplorerTxUrl } from "@/lib/stellar-config";

export interface ActivityEntry {
  id: string;
  timestamp: string;
  status: "approved" | "rejected";
  title?: string;
  amountUsdc: number;
  assetUnit?: string;
  destination: string;
  detail: string;
  txHash?: string;
}

interface ActivityLogProps {
  entries: ActivityEntry[];
}

// Never surface raw wallet, network or contract diagnostics in the spending UI.
export function displayError(message: string) {
  if (/cancelled|not allowed|timed out/i.test(message)) return "The request was cancelled or timed out. Please try again.";
  if (/passkeys are not supported/i.test(message)) return "This browser doesn’t support passkeys. Try a different browser.";
  if (/invite not found|invite has expired/i.test(message)) return "Ask the owner to send you a new invite link.";
  if (/failed to update claim record/i.test(message)) return "The pass was approved, but the invite didn’t update. Check your vault before trying again.";
  if (/^Blocked by on-chain/.test(message)) return "Check the remaining daily limit and whether the pass is frozen.";
  if (/^Too (small|big):/.test(message)) return "Check that the amount is within the allowed range.";
  if (/^(Destination must|Amount must|Pass label is required|Too many pass invites|SEP-7 |Missing SEP-7 |URI must start)/.test(message)) return message;
  return "We couldn’t complete this request. Check your connection and try again.";
}

export function ActivityLog({ entries }: ActivityLogProps) {
  return (
    <section className="panel">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="section-title">Activity</h2>
        <span className="flex items-center gap-1.5 text-xs font-semibold text-slate-600"><History size={15} /> This session</span>
      </div>
      {entries.length === 0 ? (
        <p className="mt-3 text-sm text-slate-600">Payments and pass updates will appear here.</p>
      ) : (
        <ul className="mt-2 divide-y divide-line" aria-live="polite">
          {entries.map((entry) => {
            const approved = entry.status === "approved";
            const frozen = !approved && entry.txHash;
            return (
              <li key={entry.id} className="flex items-start gap-3 py-4 last:pb-0">
                {approved ? (
                  <CheckCircle2 className="mt-0.5 size-5 text-brand" />
                ) : frozen ? (
                  <Snowflake className="mt-0.5 size-5 text-sky-800" />
                ) : (
                  <XCircle className="mt-0.5 size-5 text-rose-700" />
                )}
                <div className="min-w-0 flex-1 space-y-1">
                  <p className="text-sm font-bold">
                    {entry.title ?? (
                      <>
                        {approved ? "Sent" : "Blocked"}{" "}
                        <span className="font-mono">{entry.amountUsdc} {entry.assetUnit ?? "XLM"}</span>
                      </>
                    )}
                  </p>
                  <p className="text-sm leading-relaxed text-slate-600">
                    {approved || frozen ? entry.detail : displayError(entry.detail)}
                  </p>
                  <p className="font-mono text-xs leading-5 text-slate-600">
                    {entry.destination.slice(0, 8)}...{entry.destination.slice(-6)} · {entry.timestamp}
                  </p>
                </div>
                {entry.txHash && (
                  <a
                    href={getExplorerTxUrl(entry.txHash)}
                    target="_blank"
                    rel="noreferrer"
                    aria-label="View transaction on Stellar Expert"
                    className="text-link min-w-11 justify-center rounded-xl hover:bg-teal-50 sm:px-2"
                  >
                    <span className="hidden sm:inline">Stellar Expert</span><ArrowUpRight size={18} />
                  </a>
                )}
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}
