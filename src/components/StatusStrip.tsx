"use client";

import { useEffect, useState } from "react";
import { ExternalLink } from "lucide-react";
import { STELLAR_CONFIG, getExplorerContractUrl } from "@/lib/stellar-config";

interface HealthResponse {
  ok: boolean;
  rpc: { ok: boolean; latestLedger: number | null; protocolVersion: number | null };
  contract: { ok: boolean; contractId: string };
  relayer: { ok: boolean; ozChannelsConfigured: boolean };
  redis: { ok: boolean; mode: "redis" | "memory" };
}

function StatusDot({ ok, loading }: { ok?: boolean; loading: boolean }) {
  if (loading) {
    return <span className="size-2 animate-pulse rounded-full bg-slate-300" />;
  }
  return (
    <span
      className={`size-2 rounded-full ${ok ? "bg-emerald-500" : "bg-amber-500"}`}
    />
  );
}

export function StatusStrip() {
  const [health, setHealth] = useState<HealthResponse | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let active = true;
    fetch("/api/health", { cache: "no-store" })
      .then((res) => res.json())
      .then((data: HealthResponse) => {
        if (active) setHealth(data);
      })
      .catch(() => {
        if (active) setHealth(null);
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, []);

  const contractShort = `${STELLAR_CONFIG.contracts.pausableSpendingLimit.slice(0, 6)}...${STELLAR_CONFIG.contracts.pausableSpendingLimit.slice(-4)}`;

  return (
    <section
      aria-label="Live Testnet status"
      className="flex flex-wrap items-center justify-center gap-x-5 gap-y-2 rounded-2xl border border-line bg-white/60 px-4 py-2.5 text-xs text-slate-700"
    >
      <span className="inline-flex items-center gap-2 font-medium">
        <StatusDot ok={health?.rpc.ok} loading={loading} />
        Testnet RPC
        {health?.rpc.latestLedger ? (
          <span className="font-mono text-slate-500">L#{health.rpc.latestLedger}</span>
        ) : null}
      </span>
      <span className="inline-flex items-center gap-1.5 rounded-full bg-teal-50 px-2 py-0.5 font-semibold text-teal-900">
        Protocol {health?.rpc.protocolVersion ?? 30} (CAP-84)
      </span>
      <a
        href={getExplorerContractUrl(STELLAR_CONFIG.contracts.pausableSpendingLimit)}
        target="_blank"
        rel="noreferrer"
        className="inline-flex items-center gap-1.5 font-medium transition-colors hover:text-brand"
      >
        <StatusDot ok={health?.contract.ok} loading={loading} />
        PausableSpendingLimit v2
        <span className="font-mono text-slate-500">{contractShort}</span>
        <ExternalLink size={12} className="text-slate-400" />
      </a>
      <span className="inline-flex items-center gap-2 font-medium">
        <StatusDot ok={health?.relayer.ok} loading={loading} />
        Gas Sponsor
      </span>
      <span className="inline-flex items-center gap-2 font-medium">
        <StatusDot ok={health?.redis.ok} loading={loading} />
        {health?.redis.mode === "redis" ? "Upstash Redis" : "Store"}
      </span>
    </section>
  );
}
