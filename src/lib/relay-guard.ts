import {
  Address,
  FeeBumpTransaction,
  TransactionBuilder,
  xdr,
} from "@stellar/stellar-sdk";
import { STELLAR_CONFIG } from "./stellar-config";

export const MAX_RELAY_FEE_STROOPS = 5_000_000;

export const ALLOWED_STATIC_CONTRACTS = new Set<string>([
  STELLAR_CONFIG.contracts.pausableSpendingLimit,
  STELLAR_CONFIG.contracts.pausableSpendingLimitV1,
  STELLAR_CONFIG.contracts.spendingLimit,
  STELLAR_CONFIG.contracts.weightedThreshold,
  STELLAR_CONFIG.contracts.threshold,
  STELLAR_CONFIG.contracts.webauthnVerifier,
  STELLAR_CONFIG.contracts.ed25519Verifier,
  STELLAR_CONFIG.contracts.nativeXlmSac,
  STELLAR_CONFIG.contracts.usdcSac,
]);

export const ALLOWED_SMART_ACCOUNT_METHODS = new Set<string>([
  "add_context_rule",
  "remove_context_rule",
  "update_context_rule_name",
  "add_signer",
  "remove_signer",
  "add_policy",
  "remove_policy",
  "get_context_rule",
  "get_context_rules_count",
  "execute",
  "__check_auth",
]);

export type RelayGuardResult =
  | { ok: true }
  | { ok: false; reason: string };

function decodeXdrString(value: unknown): string {
  if (typeof value === "string") return value;
  if (value && typeof value === "object" && "bytes" in value) {
    const bytes = (value as { bytes: Uint8Array }).bytes;
    return Buffer.from(bytes).toString("utf8");
  }
  return String(value ?? "");
}

function validateHostFunction(func: xdr.HostFunction): RelayGuardResult {
  if (func.type === "hostFunctionTypeInvokeContract") {
    const args = func.invokeContract;
    const contractAddress = Address.fromScAddress(args.contractAddress).toString();
    const fnName = decodeXdrString(args.functionName);

    if (ALLOWED_STATIC_CONTRACTS.has(contractAddress)) {
      return { ok: true };
    }

    if (contractAddress.startsWith("C") && ALLOWED_SMART_ACCOUNT_METHODS.has(fnName)) {
      return { ok: true };
    }

    return {
      ok: false,
      reason: `Unlisted contract or method rejected: ${contractAddress}.${fnName}`,
    };
  }

  if (func.type === "hostFunctionTypeCreateContractV2") {
    const executable = func.createContractV2.executable;
    if (executable.type === "contractExecutableWasm") {
      const rawHash = executable.wasmHash as unknown as Uint8Array | { bytes: Uint8Array } | string;
      const wasmHashHex =
        typeof rawHash === "string"
          ? rawHash.toLowerCase()
          : Buffer.from("bytes" in rawHash ? rawHash.bytes : rawHash).toString("hex");
      if (wasmHashHex === STELLAR_CONFIG.accountWasmHash) {
        return { ok: true };
      }
      return {
        ok: false,
        reason: `Contract deployment with unlisted WASM hash rejected: ${wasmHashHex}`,
      };
    }
    return {
      ok: false,
      reason: "Only Smart Account WASM deployments are permitted.",
    };
  }

  return {
    ok: false,
    reason: `Unsupported host function type rejected: ${func.type}`,
  };
}

export function validateRelayPayload(payload: {
  xdr?: string;
  func?: string;
  auth?: string[];
}): RelayGuardResult {
  if (!payload.xdr && !payload.func) {
    return { ok: false, reason: "Provide either xdr or func payload." };
  }

  if (payload.xdr) {
    let parsed: ReturnType<typeof TransactionBuilder.fromXDR>;
    try {
      parsed = TransactionBuilder.fromXDR(payload.xdr, STELLAR_CONFIG.networkPassphrase);
    } catch {
      return { ok: false, reason: "Malformed transaction XDR." };
    }

    if (parsed instanceof FeeBumpTransaction) {
      return { ok: false, reason: "FeeBumpTransaction envelopes are not permitted." };
    }

    const feeStroops = Number(parsed.fee);
    if (!Number.isFinite(feeStroops) || feeStroops > MAX_RELAY_FEE_STROOPS) {
      return {
        ok: false,
        reason: `Transaction fee ${parsed.fee} exceeds relay ceiling of ${MAX_RELAY_FEE_STROOPS} stroops.`,
      };
    }

    if (parsed.operations.length === 0) {
      return { ok: false, reason: "Transaction must include at least one operation." };
    }

    for (const op of parsed.operations) {
      if (op.type !== "invokeHostFunction") {
        return {
          ok: false,
          reason: `Operation type "${op.type}" is not permitted by the PocketPass relay guard.`,
        };
      }
      const check = validateHostFunction(op.func);
      if (!check.ok) return check;
    }
  }

  if (payload.func) {
    let hostFunc: xdr.HostFunction;
    try {
      hostFunc = xdr.HostFunction.fromXDR(payload.func, "base64");
    } catch {
      return { ok: false, reason: "Malformed host function XDR." };
    }
    const check = validateHostFunction(hostFunc);
    if (!check.ok) return check;
  }

  return { ok: true };
}
