import { NextRequest, NextResponse } from "next/server";
import {
  Account,
  Address,
  BASE_FEE,
  Operation,
  StrKey,
  TransactionBuilder,
  nativeToScVal,
  rpc,
  scValToNative,
  xdr,
} from "@stellar/stellar-sdk";
import { STELLAR_CONFIG, getAssetConfig, type AssetCode } from "@/lib/stellar-config";
import { checkRateLimit, getClientIp } from "@/lib/rate-limit";
import testnetManifest from "../../../../../deployments/testnet.json";

const STATE_WINDOW_SECONDS = 60;
const STATE_MAX_PER_IP = 60;
const ALLOWED_POLICY_IDS = new Set<string>([
  STELLAR_CONFIG.contracts.pausableSpendingLimit,
  STELLAR_CONFIG.contracts.pausableSpendingLimitV1,
  STELLAR_CONFIG.contracts.spendingLimit,
]);

const SIM_SOURCE_PUBLIC_KEY = "GBLUQI3AOWNPAO5QTALPCN353A5WR24YEBRMHDHG2N4LHZBIDC2DEXY2";

interface SpendingHistoryEntry {
  amount: bigint | number | string;
  ledger_sequence: number;
}

interface RawSpendingLimitData {
  cached_total_spent: bigint | number | string;
  period_ledgers: number;
  spending_limit: bigint | number | string;
  spending_history?: SpendingHistoryEntry[];
}

function stroopsToNumber(value: bigint | number | string): number {
  return Number(BigInt(value)) / 10_000_000;
}

function buildSimTx(contractId: string, functionName: string, args: xdr.ScVal[]) {
  return new TransactionBuilder(new Account(SIM_SOURCE_PUBLIC_KEY, "1"), {
    fee: BASE_FEE,
    networkPassphrase: STELLAR_CONFIG.networkPassphrase,
  })
    .addOperation(
      Operation.invokeHostFunction({
        func: xdr.HostFunction.hostFunctionTypeInvokeContract(
          new xdr.InvokeContractArgs({
            contractAddress: Address.fromString(contractId).toScAddress(),
            functionName,
            args,
          })
        ),
        auth: [],
      })
    )
    .setTimeout(30)
    .build();
}

export async function GET(request: NextRequest) {
  const rl = await checkRateLimit({
    bucket: "account_state",
    ip: getClientIp(request.headers),
    limit: STATE_MAX_PER_IP,
    windowSeconds: STATE_WINDOW_SECONDS,
  });
  if (rl.limited) {
    return NextResponse.json(
      {
        success: false,
        errorCode: "RATE_LIMITED",
        error: "Too many state requests. Please slow down and retry.",
      },
      { status: 429 }
    );
  }

  const { searchParams } = new URL(request.url);
  const requestedPolicyId = searchParams.get("policyContractId")?.trim();
  if (requestedPolicyId && !ALLOWED_POLICY_IDS.has(requestedPolicyId)) {
    return NextResponse.json(
      {
        success: false,
        error: "Unsupported policyContractId.",
      },
      { status: 400 }
    );
  }
  const contractId =
    searchParams.get("contractId")?.trim() ||
    testnetManifest.demoSmartAccountId ||
    "";
  const ruleIdRaw = searchParams.get("ruleId") ?? "1";
  const ruleId = Number(ruleIdRaw);
  const policyParam = searchParams.get("policyContractId")?.trim() ?? "";
  const policyContractId =
    policyParam && StrKey.isValidContract(policyParam)
      ? policyParam
      : STELLAR_CONFIG.contracts.spendingLimit;
  const assetParam = (searchParams.get("asset") ?? "XLM").toUpperCase();
  const asset: AssetCode = assetParam === "USDC" ? "USDC" : "XLM";
  const assetCfg = getAssetConfig(asset);

  if (!contractId || !StrKey.isValidContract(contractId)) {
    return NextResponse.json(
      { success: false, error: "Invalid or missing Smart Account C... contractId." },
      { status: 400 }
    );
  }
  if (!Number.isInteger(ruleId) || ruleId < 0) {
    return NextResponse.json(
      { success: false, error: "ruleId must be a non-negative integer." },
      { status: 400 }
    );
  }

  try {
    const server = new rpc.Server(STELLAR_CONFIG.rpcUrl);
    const latestLedger = (await server.getLatestLedger()).sequence;

    const xlmBalTx = buildSimTx(STELLAR_CONFIG.contracts.nativeXlmSac, "balance", [
      Address.fromString(contractId).toScVal(),
    ]);
    const usdcBalTx = buildSimTx(STELLAR_CONFIG.contracts.usdcSac, "balance", [
      Address.fromString(contractId).toScVal(),
    ]);
    const slTx = buildSimTx(
      policyContractId,
      "get_spending_limit_data",
      [nativeToScVal(ruleId, { type: "u32" }), Address.fromString(contractId).toScVal()]
    );
    const isPausable =
      policyContractId === STELLAR_CONFIG.contracts.pausableSpendingLimit;
    const pausedTx = isPausable
      ? buildSimTx(policyContractId, "is_paused", [
          nativeToScVal(ruleId, { type: "u32" }),
          Address.fromString(contractId).toScVal(),
        ])
      : null;
    const ruleTx = buildSimTx(contractId, "get_context_rule", [
      nativeToScVal(ruleId, { type: "u32" }),
    ]);
    const rulesCountTx = buildSimTx(contractId, "get_context_rules_count", []);

    const [xlmSim, usdcSim, slSim, pausedSim, ruleSim, rulesCountSim] =
      await Promise.all([
        server.simulateTransaction(xlmBalTx),
        server.simulateTransaction(usdcBalTx),
        server.simulateTransaction(slTx),
        pausedTx ? server.simulateTransaction(pausedTx) : Promise.resolve(null),
        server.simulateTransaction(ruleTx),
        server.simulateTransaction(rulesCountTx),
      ]);

    const balanceXlm =
      !rpc.Api.isSimulationError(xlmSim) && xlmSim.result?.retval
        ? stroopsToNumber(BigInt(scValToNative(xlmSim.result.retval)))
        : 0;

    const balanceUsdc =
      !rpc.Api.isSimulationError(usdcSim) && usdcSim.result?.retval
        ? stroopsToNumber(BigInt(scValToNative(usdcSim.result.retval)))
        : 0;

    const contextRulesCount =
      !rpc.Api.isSimulationError(rulesCountSim) && rulesCountSim.result?.retval
        ? Number(scValToNative(rulesCountSim.result.retval))
        : 0;

    const paused =
      pausedSim && !rpc.Api.isSimulationError(pausedSim) && pausedSim.result?.retval
        ? Boolean(scValToNative(pausedSim.result.retval))
        : false;

    let ruleActive = false;
    let ruleName: string | null = null;
    let validUntil: number | null = null;
    if (!rpc.Api.isSimulationError(ruleSim) && ruleSim.result?.retval) {
      try {
        const nativeRule = scValToNative(ruleSim.result.retval) as {
          name?: string;
          valid_until?: number | null;
        };
        if (nativeRule && typeof nativeRule.name === "string") {
          ruleName = nativeRule.name;
        }
        if (
          nativeRule &&
          typeof nativeRule.valid_until === "number" &&
          nativeRule.valid_until > 0
        ) {
          validUntil = nativeRule.valid_until;
        }
      } catch {
        // Ignore rule parse mismatch; existence already proven by non-error sim
      }
      const isExpired = validUntil !== null && latestLedger >= validUntil;
      ruleActive = !paused && !isExpired;
    }
    const expired = validUntil !== null && latestLedger >= validUntil;

    let spendingLimit = 0;
    let spent = 0;
    let remaining = 0;
    let periodLedgers: number = STELLAR_CONFIG.defaults.ledgersPerDay;
    let history: Array<{ amount: number; ledgerSequence: number }> = [];

    if (!rpc.Api.isSimulationError(slSim) && slSim.result?.retval) {
      const raw = scValToNative(slSim.result.retval) as RawSpendingLimitData;
      spendingLimit = stroopsToNumber(raw.spending_limit);
      spent = stroopsToNumber(raw.cached_total_spent);
      remaining = Math.max(0, Number((spendingLimit - spent).toFixed(7)));
      periodLedgers = Number(raw.period_ledgers);
      history = (raw.spending_history ?? []).map((entry) => ({
        amount: stroopsToNumber(entry.amount),
        ledgerSequence: Number(entry.ledger_sequence),
      }));
    }

    return NextResponse.json({
      success: true,
      source: "soroban-testnet-rpc",
      asset,
      assetSac: assetCfg.sac,
      contractId,
      ruleId,
      policyContractId,
      paused,
      expired,
      validUntil,
      ruleActive,
      ruleName,
      contextRulesCount,
      latestLedger,
      balanceXlm,
      balanceUsdc,
      spendingLimit,
      spent,
      remaining,
      // Keep backward-compatible fields for existing callers
      spendingLimitXlm: spendingLimit,
      spentXlm: spent,
      remainingXlm: remaining,
      periodLedgers,
      history: history.map((h) => ({ ...h, amountXlm: h.amount })),
    });
  } catch (error) {
    return NextResponse.json(
      {
        success: false,
        error:
          error instanceof Error ? error.message : "Failed to query Stellar Testnet RPC.",
      },
      { status: 502 }
    );
  }
}
