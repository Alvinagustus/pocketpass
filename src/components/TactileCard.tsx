"use client";

import { useState, type MouseEvent } from "react";
import { Clock, ShieldCheck, Snowflake, WifiOff } from "lucide-react";

interface TactileCardProps {
  label: string;
  holderRole: string;
  spentUsdc: number;
  dailyCapUsdc: number;
  frozen: boolean;
  expiryLabel: string;
  contractShort: string;
  assetUnit?: string;
  feedback: "idle" | "approved" | "rejected";
}

export function TactileCard({
  label,
  holderRole,
  spentUsdc,
  dailyCapUsdc,
  frozen,
  expiryLabel,
  contractShort,
  assetUnit = "XLM",
  feedback,
}: TactileCardProps) {
  const [tilt, setTilt] = useState({ rx: 0, ry: 0, gx: 50, gy: 50 });

  const remaining = Math.max(0, Number((dailyCapUsdc - spentUsdc).toFixed(2)));
  const pct = dailyCapUsdc > 0 ? Math.min(100, (spentUsdc / dailyCapUsdc) * 100) : 0;

  function handleMove(event: MouseEvent<HTMLDivElement>) {
    const rect = event.currentTarget.getBoundingClientRect();
    const px = (event.clientX - rect.left) / rect.width;
    const py = (event.clientY - rect.top) / rect.height;
    setTilt({
      rx: (0.5 - py) * 10,
      ry: (px - 0.5) * 12,
      gx: px * 100,
      gy: py * 100,
    });
  }

  function handleLeave() {
    setTilt({ rx: 0, ry: 0, gx: 50, gy: 50 });
  }

  const cardSurface = frozen
    ? "from-[#2c313a] via-[#20242b] to-[#171a1f]"
    : feedback === "rejected"
      ? "from-[#3b1521] via-[#1f1620] to-[#13171e]"
      : "from-[#17202b] via-[#121821] to-[#0d1117]";

  return (
    <div
      className="perspective-[1000px]"
      onMouseMove={handleMove}
      onMouseLeave={handleLeave}
    >
      <div
        className={`relative overflow-hidden rounded-3xl bg-gradient-to-br ${cardSurface} p-6 text-white shadow-[0_24px_50px_-20px_rgba(17,19,24,0.45)] transition-transform duration-150 ease-out sm:p-7 ${
          feedback === "rejected" ? "pp-shake ring-2 ring-rose-500/70" : ""
        } ${feedback === "approved" ? "pp-pulse ring-2 ring-teal-400/70" : ""}`}
        style={{
          transform: `rotateX(${tilt.rx}deg) rotateY(${tilt.ry}deg)`,
        }}
      >
        <div
          className="pointer-events-none absolute inset-0 opacity-45 transition-opacity"
          style={{
            background: `radial-gradient(circle at ${tilt.gx}% ${tilt.gy}%, rgba(255,255,255,0.18), transparent 55%)`,
          }}
        />

        <div className="relative flex items-start justify-between gap-4">
          <div>
            <p className="text-xs font-medium tracking-[0.14em] text-slate-300 uppercase">
              PocketPass · {holderRole}
            </p>
            <h2 className="mt-1.5 text-xl font-semibold tracking-tight text-white sm:text-2xl">
              {label}
            </h2>
          </div>

          <span
            className={`inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-xs font-medium ${
              frozen
                ? "bg-sky-400/15 text-sky-200 ring-1 ring-sky-300/30"
                : feedback === "rejected"
                  ? "bg-rose-400/15 text-rose-200 ring-1 ring-rose-300/30"
                  : "bg-teal-400/15 text-teal-200 ring-1 ring-teal-300/30"
            }`}
          >
            {frozen ? (
              <>
                <Snowflake className="h-3.5 w-3.5" /> Frozen
              </>
            ) : feedback === "rejected" ? (
              <>
                <WifiOff className="h-3.5 w-3.5" /> Blocked
              </>
            ) : (
              <>
                <ShieldCheck className="h-3.5 w-3.5" /> Active
              </>
            )}
          </span>
        </div>

        <div className="relative mt-8">
          <div className="flex items-end justify-between gap-4">
            <div>
              <p className="text-xs text-slate-400">
                {frozen ? "Pass status" : "Remaining today"}
              </p>
              <p className="mt-1 font-mono text-3xl font-semibold tracking-tight sm:text-4xl">
                {frozen ? (
                  <>
                    0 <span className="text-base font-medium text-sky-200">{assetUnit} (Frozen)</span>
                  </>
                ) : (
                  <>
                    {remaining}{" "}
                    <span className="text-base font-medium text-slate-300">{assetUnit}</span>
                  </>
                )}
              </p>
            </div>
            <div className="text-right">
              <p className="text-xs text-slate-400">Daily cap</p>
              <p className="mt-1 font-mono text-sm font-medium text-slate-200">
                {spentUsdc} / {dailyCapUsdc} {assetUnit}
              </p>
            </div>
          </div>

          <div className="mt-4 h-2 w-full overflow-hidden rounded-full bg-white/10">
            <div
              className={`h-full rounded-full transition-all duration-300 ${
                frozen
                  ? "bg-sky-300"
                  : feedback === "rejected"
                    ? "bg-rose-400"
                    : "bg-teal-400"
              }`}
              style={{ width: `${pct}%` }}
            />
          </div>
        </div>

        <div className="relative mt-7 flex flex-wrap items-center justify-between gap-3 border-t border-white/10 pt-4 text-xs text-slate-300">
          <span className="inline-flex items-center gap-1.5">
            <Clock className="h-3.5 w-3.5 text-slate-400" />
            Expires in {expiryLabel}
          </span>
          <span className="font-mono text-slate-400">{contractShort}</span>
        </div>
      </div>
    </div>
  );
}
