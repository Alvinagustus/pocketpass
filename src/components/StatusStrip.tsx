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

function StatusDot({
  ok,
  loading,
  label,
}: {
  ok?: boolean;
  loading: boolean;
  label: string;
}) {
  const statusText = loading ? "checking" : ok ? "online" : "degraded";
  return (
    <>
      <span
        aria-hidden="true"
        className={`size-2 rounded-full ${
          loading
            ? "animate-pulse bg-slate-300"
            : ok
              ? "bg-emerald-500"
              : "bg-amber-500"
        }`}
      />
      <span className="sr-only">
        {label}: {statusText}
      </span>
    </>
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

  const contractShort = STELLAR_CONFIG.contracts.pausableSpendingLimit
    ? `${STELLAR_CONFIG.contracts.pausableSpendingLimit.slice(0, 6)}...${STELLAR_CONFIG.contracts.pausableSpendingLimit.slice(-4)}`
    : "Not set";

  return (
    <section
      role="status"
      aria-live="polite"
      aria-label="Live Stellar network status"
      className="flex flex-wrap items-center justify-center gap-x-5 gap-y-2 rounded-2xl border border-line bg-white/80 px-4 py-2.5 text-xs text-slate-700"
    >
      <span className="inline-flex items-center gap-2 font-medium">
        <StatusDot ok={health?.rpc.ok} loading={loading} label="Testnet RPC" />
        {STELLAR_CONFIG.network === "mainnet" ? "Mainnet RPC" : "Testnet RPC"}
        {health?.rpc.latestLedger ? (
          <span className="font-mono text-slate-600">L#{health.rpc.latestLedger}</span>
        ) : null}
      </span>
      <span className="inline-flex items-center gap-1.5 rounded-full bg-teal-50 px-2 py-0.5 font-semibold text-teal-900">
        {loading
          ? "Checking protocol..."
          : health?.rpc.protocolVersion
            ? `Protocol ${health.rpc.protocolVersion} (CAP-84)`
            : "Protocol unknown"}
      </span>
      {STELLAR_CONFIG.contracts.pausableSpendingLimit && (
        <a
          href={getExplorerContractUrl(STELLAR_CONFIG.contracts.pausableSpendingLimit)}
          target="_blank"
          rel="noreferrer"
          className="inline-flex items-center gap-1.5 font-medium transition-colors hover:text-brand"
        >
          <StatusDot
            ok={health?.contract.ok}
            loading={loading}
            label="PausableSpendingLimit v2"
          />
          PausableSpendingLimit v2
          <span className="font-mono text-slate-600">{contractShort}</span>
          <ExternalLink size={12} aria-hidden="true" className="text-slate-500" />
        </a>
      )}
      <span className="inline-flex items-center gap-2 font-medium">
        <StatusDot ok={health?.relayer.ok} loading={loading} label="Gas Sponsor" />
        Gas Sponsor
      </span>
      <span className="inline-flex items-center gap-2 font-medium">
        <StatusDot ok={health?.redis.ok} loading={loading} label="Claims store" />
        {health?.redis.mode === "redis" ? "Upstash Redis" : "Store"}
      </span>
    </section>
  );
}
