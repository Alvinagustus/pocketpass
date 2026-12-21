"use client";

import { useId, type PointerEvent, type ReactNode } from "react";
import { Ban, Snowflake, Wifi } from "lucide-react";

function PassMark() {
  return (
    <svg aria-hidden="true" viewBox="0 0 40 36" width="40" height="36" fill="currentColor">
      <rect x="2" y="5" width="28" height="21" rx="5" transform="rotate(-12 16 15)" opacity=".55" />
      <rect x="7" y="11" width="32" height="23" rx="5" />
      <path d="M13 18h20" stroke="var(--mark-cutout, white)" strokeWidth="3" />
    </svg>
  );
}

export function PocketPassBrand() {
  return (
    <div className="flex items-center gap-2 text-[1.35rem] font-extrabold tracking-[-0.055em] sm:text-2xl">
      <span className="text-brand"><PassMark /></span>
      PocketPass
    </div>
  );
}

function Chip() {
  return (
    <svg className="chip" aria-hidden="true" viewBox="0 0 54 42" fill="none" stroke="currentColor">
      <rect x="16" y="8" width="22" height="26" rx="5" />
      <path d="M0 14h16m22 0h16M0 28h16m22 0h16M27 0v8m0 26v8M7 0l11 9m18 0L47 0M7 42l11-9m18 0 11 9" />
    </svg>
  );
}

function Engraving() {
  const id = useId();
  return (
    <svg className="engraving" aria-hidden="true" viewBox="0 0 500 320" preserveAspectRatio="none" fill="none">
      <defs>
        <linearGradient id={id} x1="0" y1="1" x2="1" y2="0">
          <stop stopColor="currentColor" stopOpacity="0" />
          <stop offset=".55" stopColor="currentColor" />
          <stop offset="1" stopColor="currentColor" stopOpacity=".12" />
        </linearGradient>
      </defs>
      <g stroke={`url(#${id})`} strokeWidth=".85">
        {Array.from({ length: 64 }, (_, i) => (
          <path key={i} d={`M-20 ${210 + 3 * i} C${310 - i} ${460 - 5 * i} ${240 + i * 3} ${-130 + 8 * i} 540 ${55 + i * 3}`} />
        ))}
      </g>
    </svg>
  );
}

function trackLight(event: PointerEvent<HTMLDivElement>) {
  if (event.pointerType === "touch" || window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
  const { currentTarget, clientX, clientY } = event;
  const rect = currentTarget.getBoundingClientRect();
  const x = (clientX - rect.left) / rect.width;
  const y = (clientY - rect.top) / rect.height;
  currentTarget.style.setProperty("--rx", `${(0.5 - y) * 9}deg`);
  currentTarget.style.setProperty("--ry", `${(x - 0.5) * 12}deg`);
  currentTarget.style.setProperty("--glint-x", `${x * 100}%`);
  currentTarget.style.setProperty("--glint-y", `${y * 100}%`);
}

function PassSurface({ children }: { children: ReactNode }) {
  return (
    <div className="pass-stage" onPointerMove={trackLight} onPointerLeave={(event) => {
      for (const name of ["--rx", "--ry", "--glint-x", "--glint-y"]) event.currentTarget.style.removeProperty(name);
    }}>
      <div className="pass-face">
        <Engraving />
        {children}
      </div>
    </div>
  );
}

export function PassPreview() {
  return (
    <div className="pass-preview" aria-hidden="true">
      <div className="pass-back"><Engraving /></div>
      <PassSurface>
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-[1.6cqw] text-[5cqw] font-extrabold tracking-[-0.05em]">
            <PassMark /> PocketPass
          </div>
          <Wifi className="size-[7cqw] rotate-90" />
        </div>
        <Chip />
        <div className="flex items-end justify-between">
          <div>
            <p className="text-[2.5cqw] font-semibold tracking-[.18em] text-slate-200 uppercase">Spending pass</p>
            <p className="mt-[1cqw] font-mono text-[4.2cqw] font-medium">XLM <span className="text-teal-200">/</span> USDC</p>
          </div>
          <svg viewBox="0 0 40 40" className="size-[9cqw]" fill="none" stroke="currentColor" strokeWidth="3.5">
            <path d="M5 24A16 16 0 0 1 32 9m3 7A16 16 0 0 1 8 31M1 26 39 6M1 34 39 14" />
          </svg>
        </div>
      </PassSurface>
    </div>
  );
}

interface TactileCardProps {
  label: string;
  subtitle?: string;
  spentUsdc: number | null;
  dailyCapUsdc: number;
  frozen: boolean;
  syncing?: boolean;
  contractShort: string;
  assetUnit: string;
  tint?: "obsidian" | "cobalt" | "bronze";
  feedback: "idle" | "approved" | "rejected";
}

export function TactileCard({
  label,
  subtitle,
  spentUsdc,
  dailyCapUsdc,
  frozen,
  syncing = false,
  contractShort,
  assetUnit,
  tint = "obsidian",
  feedback,
}: TactileCardProps) {
  const remaining = spentUsdc === null ? null : Math.max(0, Number((dailyCapUsdc - spentUsdc).toFixed(7)));
  const pct = dailyCapUsdc > 0 ? Math.min(100, ((spentUsdc ?? 0) / dailyCapUsdc) * 100) : 0;
  const blocked = feedback === "rejected" && !frozen;
  const state = frozen ? "frozen" : blocked ? "blocked" : remaining === null ? "unknown" : "active";

  return (
    <div className={`live-pass ${blocked ? "pp-shake" : feedback === "approved" ? "pp-pulse" : ""}`} data-state={state} data-tint={tint}>
      <PassSurface>
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0">
            <h2 className="flex items-center gap-2 text-lg font-bold tracking-tight sm:text-xl">
              <PassMark /> <span className="truncate">{label}</span>
            </h2>
            {subtitle && (
              <p className="mt-0.5 pl-12 text-[11px] font-semibold tracking-[0.14em] text-slate-200/90 uppercase">
                {subtitle}
              </p>
            )}
          </div>
          <span className="pass-state shrink-0" role="status">
            {frozen ? <Snowflake size={15} /> : blocked ? <Ban size={15} /> : <span className="size-1.5 rounded-full bg-current" />}
            {frozen ? "Frozen" : blocked ? "Blocked" : remaining === null ? (syncing ? "Syncing..." : "Not synced") : "Active"}
          </span>
        </div>
        <div className="flex items-center justify-between gap-3">
          <div>
            <p className="text-sm font-medium text-slate-200">Remaining today</p>
            <p className="mt-1 font-mono text-[clamp(1.75rem,8cqw,2.75rem)] leading-tight font-semibold tracking-tight">
              {frozen ? 0 : remaining ?? "..."}{" "}
              <span className="text-base text-slate-100">{assetUnit}{frozen && " (Frozen)"}</span>
            </p>
          </div>
          <Chip />
        </div>
        <div>
          <div className="flex flex-wrap items-baseline justify-between gap-x-2 gap-y-1 text-xs text-slate-200">
            <span>Spent today</span>
            <span className="font-mono">{spentUsdc ?? "..."} / {dailyCapUsdc} {assetUnit}</span>
          </div>
          <div className="mt-2.5 h-1.5 overflow-hidden rounded-full bg-white/20">
            <div className="h-full rounded-full bg-current transition-[width] duration-500" style={{ width: `${pct}%` }} />
          </div>
          <div className="mt-5 flex flex-wrap items-center justify-between gap-2 text-xs text-slate-200">
            <span className="font-bold">PocketPass</span>
            <span className="font-mono">{contractShort}</span>
          </div>
        </div>
      </PassSurface>
    </div>
  );
}
