"use client";

import { ArrowUpRight, CheckCircle2, XCircle } from "lucide-react";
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

export function ActivityLog({ entries }: ActivityLogProps) {
  return (
    <div className="rounded-2xl border border-[#ddd9cf] bg-white p-5 shadow-xs">
      <h3 className="text-sm font-semibold text-slate-900">Activity</h3>

      {entries.length === 0 ? (
        <p className="mt-3 text-sm text-slate-500">
          No activity yet. Create a pass, approve it, or send a payment to see confirmed transactions here.
        </p>
      ) : (
        <ul className="mt-3 divide-y divide-[#eceae3]">
          {entries.map((entry) => (
            <li
              key={entry.id}
              className="flex flex-wrap items-start justify-between gap-3 py-3 first:pt-1 last:pb-0"
            >
              <div className="flex items-start gap-2.5">
                {entry.status === "approved" ? (
                  <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-teal-700" />
                ) : (
                  <XCircle className="mt-0.5 h-4 w-4 shrink-0 text-rose-700" />
                )}
                <div>
                  <p className="text-sm font-medium text-slate-900">
                    {entry.title ? (
                      entry.title
                    ) : (
                      <>
                        {entry.status === "approved" ? "Sent" : "Blocked"}{" "}
                        <span className="font-mono">
                          {entry.amountUsdc} {entry.assetUnit ?? "XLM"}
                        </span>
                      </>
                    )}
                  </p>
                  <p className="mt-0.5 text-xs text-slate-600">{entry.detail}</p>
                  <p className="mt-0.5 font-mono text-[11px] text-slate-400">
                    {entry.destination.slice(0, 8)}...{entry.destination.slice(-6)} · {entry.timestamp}
                  </p>
                </div>
              </div>

              {entry.txHash && (
                <a
                  href={getExplorerTxUrl(entry.txHash)}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex items-center gap-1 rounded-lg border border-[#ddd9cf] px-2.5 py-1 text-xs font-medium text-teal-800 transition hover:bg-teal-50"
                >
                  Stellar Expert <ArrowUpRight className="h-3 w-3" />
                </a>
              )}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
