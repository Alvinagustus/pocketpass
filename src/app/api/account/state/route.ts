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
import { STELLAR_CONFIG } from "@/lib/stellar-config";
import testnetManifest from "../../../../../deployments/testnet.json";

const NATIVE_XLM_SAC = "CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC";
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

export async function GET(request: NextRequest) {
  const { searchParams } = new URL(request.url);
  const contractId =
    searchParams.get("contractId")?.trim() ||
    testnetManifest.demoSmartAccountId ||
    "";
  const ruleIdRaw = searchParams.get("ruleId") ?? "1";
  const ruleId = Number(ruleIdRaw);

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
    const simSource = new Account(SIM_SOURCE_PUBLIC_KEY, "1");

    const balTx = new TransactionBuilder(simSource, {
      fee: BASE_FEE,
      networkPassphrase: STELLAR_CONFIG.networkPassphrase,
    })
      .addOperation(
        Operation.invokeHostFunction({
          func: xdr.HostFunction.hostFunctionTypeInvokeContract(
            new xdr.InvokeContractArgs({
              contractAddress: Address.fromString(NATIVE_XLM_SAC).toScAddress(),
              functionName: "balance",
              args: [Address.fromString(contractId).toScVal()],
            })
          ),
          auth: [],
        })
      )
      .setTimeout(30)
      .build();

    const slTx = new TransactionBuilder(new Account(SIM_SOURCE_PUBLIC_KEY, "1"), {
      fee: BASE_FEE,
      networkPassphrase: STELLAR_CONFIG.networkPassphrase,
    })
      .addOperation(
        Operation.invokeHostFunction({
          func: xdr.HostFunction.hostFunctionTypeInvokeContract(
            new xdr.InvokeContractArgs({
              contractAddress: Address.fromString(
                STELLAR_CONFIG.contracts.spendingLimit
              ).toScAddress(),
              functionName: "get_spending_limit_data",
              args: [
                nativeToScVal(ruleId, { type: "u32" }),
                Address.fromString(contractId).toScVal(),
              ],
            })
          ),
          auth: [],
        })
      )
      .setTimeout(30)
      .build();

    const [balSim, slSim] = await Promise.all([
      server.simulateTransaction(balTx),
      server.simulateTransaction(slTx),
    ]);

    if (rpc.Api.isSimulationError(balSim) || !balSim.result?.retval) {
      return NextResponse.json(
        { success: false, error: "Failed to read on-chain Smart Account balance." },
        { status: 502 }
      );
    }

    const balanceStroops = BigInt(scValToNative(balSim.result.retval));
    const balanceXlm = stroopsToNumber(balanceStroops);

    let spendingLimitXlm = 0;
    let spentXlm = 0;
    let remainingXlm = 0;
    let periodLedgers: number = STELLAR_CONFIG.defaults.ledgersPerDay;
    let history: Array<{ amountXlm: number; ledgerSequence: number }> = [];

    if (!rpc.Api.isSimulationError(slSim) && slSim.result?.retval) {
      const raw = scValToNative(slSim.result.retval) as RawSpendingLimitData;
      spendingLimitXlm = stroopsToNumber(raw.spending_limit);
      spentXlm = stroopsToNumber(raw.cached_total_spent);
      remainingXlm = Math.max(0, Number((spendingLimitXlm - spentXlm).toFixed(7)));
      periodLedgers = Number(raw.period_ledgers);
      history = (raw.spending_history ?? []).map((entry) => ({
        amountXlm: stroopsToNumber(entry.amount),
        ledgerSequence: Number(entry.ledger_sequence),
      }));
    }

    return NextResponse.json({
      success: true,
      source: "soroban-testnet-rpc",
      asset: "XLM (Native SAC)",
      contractId,
      ruleId,
      latestLedger,
      balanceXlm,
      spendingLimitXlm,
      spentXlm,
      remainingXlm,
      periodLedgers,
      history,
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
