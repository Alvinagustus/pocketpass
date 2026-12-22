import {
  Address,
  FeeBumpTransaction,
  TransactionBuilder,
  xdr,
} from "@stellar/stellar-sdk";
import { STELLAR_CONFIG } from "./stellar-config";

export const MAX_RELAY_FEE_STROOPS = 5_000_000;
export const MAX_XDR_LENGTH = 16_384;
export const MAX_AUTH_ENTRIES = 16;

const PAUSABLE_METHODS = new Set<string>([
  "pause",
  "unpause",
  "set_spending_limit",
  "set_max_per_tx",
  "set_allowed_recipients",
  "is_paused",
  "get_spending_limit_data",
  "get_max_per_tx",
  "get_allowed_recipients",
]);

const LEGACY_SPENDING_LIMIT_METHODS = new Set<string>([
  "set_spending_limit",
  "get_spending_limit_data",
]);

const SAC_METHODS = new Set<string>(["transfer", "balance"]);

export const ALLOWED_CONTRACT_METHODS: Record<string, Set<string>> = {
  [STELLAR_CONFIG.contracts.pausableSpendingLimit]: PAUSABLE_METHODS,
  [STELLAR_CONFIG.contracts.pausableSpendingLimitV1]: PAUSABLE_METHODS,
  [STELLAR_CONFIG.contracts.spendingLimit]: LEGACY_SPENDING_LIMIT_METHODS,
  [STELLAR_CONFIG.contracts.nativeXlmSac]: SAC_METHODS,
  [STELLAR_CONFIG.contracts.usdcSac]: SAC_METHODS,
};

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

    const allowedForContract = ALLOWED_CONTRACT_METHODS[contractAddress];
    if (allowedForContract) {
      if (allowedForContract.has(fnName)) {
        return { ok: true };
      }
      return {
        ok: false,
        reason: `Method "${fnName}" is not permitted on contract ${contractAddress}.`,
      };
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
    if (payload.xdr.length > MAX_XDR_LENGTH) {
      return { ok: false, reason: "Transaction XDR exceeds maximum allowed size." };
    }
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
    if (payload.func.length > MAX_XDR_LENGTH) {
      return { ok: false, reason: "Host function XDR exceeds maximum allowed size." };
    }
    let hostFunc: xdr.HostFunction;
    try {
      hostFunc = xdr.HostFunction.fromXDR(payload.func, "base64");
    } catch {
      return { ok: false, reason: "Malformed host function XDR." };
    }
    const check = validateHostFunction(hostFunc);
    if (!check.ok) return check;
  }

  if (payload.auth !== undefined) {
    if (payload.auth.length > MAX_AUTH_ENTRIES) {
      return { ok: false, reason: `Too many authorization entries (max ${MAX_AUTH_ENTRIES}).` };
    }
    for (const entryXdr of payload.auth) {
      if (entryXdr.length > MAX_XDR_LENGTH) {
        return { ok: false, reason: "Authorization entry XDR exceeds maximum allowed size." };
      }
      try {
        xdr.SorobanAuthorizationEntry.fromXDR(entryXdr, "base64");
      } catch {
        return { ok: false, reason: "Malformed SorobanAuthorizationEntry XDR." };
      }
    }
  }

  return { ok: true };
}
