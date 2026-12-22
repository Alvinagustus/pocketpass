import { NextResponse } from "next/server";
import { rpc } from "@stellar/stellar-sdk";
import { STELLAR_CONFIG } from "@/lib/stellar-config";
import { getClaimsPersistenceMode } from "@/lib/claims";

export async function GET() {
  const rpcResult: {
    ok: boolean;
    latestLedger: number | null;
    protocolVersion: number | null;
    error?: string;
  } = {
    ok: false,
    latestLedger: null,
    protocolVersion: null,
  };
  const contractResult: { ok: boolean; contractId: string; error?: string } = {
    ok: false,
    contractId: STELLAR_CONFIG.contracts.pausableSpendingLimit,
  };

  try {
    const server = new rpc.Server(STELLAR_CONFIG.rpcUrl);
    const ledger = await server.getLatestLedger();
    rpcResult.ok = true;
    rpcResult.latestLedger = ledger.sequence;
    rpcResult.protocolVersion = Number(ledger.protocolVersion);

    try {
      await server.getContractWasmByContractId(
        STELLAR_CONFIG.contracts.pausableSpendingLimit
      );
      contractResult.ok = true;
    } catch (err) {
      contractResult.ok = false;
      contractResult.error =
        err instanceof Error ? err.message : "Could not verify contract WASM.";
    }
  } catch (err) {
    rpcResult.error = err instanceof Error ? err.message : "RPC unreachable.";
  }

  const redisMode = getClaimsPersistenceMode();
  const redisResult: { ok: boolean; mode: "redis" | "memory"; error?: string } = {
    ok: true,
    mode: redisMode,
  };

  if (redisMode === "redis") {
    const url = process.env.UPSTASH_REDIS_REST_URL ?? process.env.KV_REST_API_URL;
    const token = process.env.UPSTASH_REDIS_REST_TOKEN ?? process.env.KV_REST_API_TOKEN;
    if (url && token) {
      try {
        const ping = await fetch(url, {
          method: "POST",
          headers: {
            Authorization: `Bearer ${token}`,
            "Content-Type": "application/json",
          },
          body: JSON.stringify(["PING"]),
          cache: "no-store",
        });
        redisResult.ok = ping.ok;
        if (!ping.ok) redisResult.error = `HTTP ${ping.status}`;
      } catch (err) {
        redisResult.ok = false;
        redisResult.error = err instanceof Error ? err.message : "Redis ping failed.";
      }
    }
  }

  const relayerResult = {
    ok: Boolean(process.env.TESTNET_DEMO_SPONSOR_SECRET),
    ozChannelsConfigured: Boolean(process.env.PRIVATE_RELAYER_API_KEY),
  };

  const ok = rpcResult.ok && contractResult.ok && relayerResult.ok && redisResult.ok;

  return NextResponse.json(
    {
      ok,
      rpc: rpcResult,
      contract: contractResult,
      relayer: relayerResult,
      redis: redisResult,
      checkedAt: new Date().toISOString(),
    },
    {
      status: 200,
      headers: { "Cache-Control": "no-store" },
    }
  );
}
