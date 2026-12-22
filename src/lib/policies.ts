import {
  MAX_POLICIES,
  MAX_SIGNERS,
  createSpendingLimitParams,
  decodeContractError,
} from "smart-account-kit";
import { StrKey } from "@stellar/stellar-sdk";
import { STELLAR_CONFIG } from "./stellar-config";

export { MAX_POLICIES, MAX_SIGNERS, createSpendingLimitParams };

export interface DecodedPolicyError {
  contractCode: number;
  contractErrorName: string;
  family: string;
  message: string;
  isSpendingLimitError: boolean;
}

const SPENDING_LIMIT_MESSAGES: Record<number, string> = {
  3220: "SpendingLimit policy is not installed on this Smart Account.",
  3221: "Payment rejected on-chain: exceeds the current period spending limit.",
  3222: "Spending limit and period ledgers must both be greater than zero.",
  3223: "Caller is not allowed to perform this policy operation.",
  3224: "Spending history exceeded its maximum capacity.",
  3225: "SpendingLimit policy is already installed on this Smart Account.",
  3226: "Transfer amount cannot be negative.",
  3227: "SpendingLimit policy only applies to CallContract context rules.",
  3250: "Spending is currently paused by the vault owner (PassPaused #3250).",
  3251: "Payment rejected on-chain: exceeds the per-transaction cap (PerTxLimitExceeded #3251).",
  3252: "Payment rejected on-chain: destination is not in the merchant allowlist (RecipientNotAllowed #3252).",
  3253: "Per-transaction limit must be zero (unlimited) or positive (InvalidPerTxLimit #3253).",
};

const CUSTOM_POLICY_NAMES: Record<number, string> = {
  3250: "PassPaused",
  3251: "PerTxLimitExceeded",
  3252: "RecipientNotAllowed",
  3253: "InvalidPerTxLimit",
};

/**
 * Decodes a Soroban diagnostic error string or numeric contract error code
 * into a structured SpendingLimit / SmartAccount policy error.
 */
export function decodePolicyError(input: string | number): DecodedPolicyError | null {
  const diagnostic =
    typeof input === "number" ? `Error(Contract, #${input})` : input;
  const customMatch = /Error\(Contract,\s*#(\d+)\)/.exec(diagnostic);
  if (customMatch) {
    const customCode = Number(customMatch[1]);
    if (customCode in CUSTOM_POLICY_NAMES) {
      return {
        contractCode: customCode,
        contractErrorName: CUSTOM_POLICY_NAMES[customCode],
        family: "PausableSpendingLimit",
        message: SPENDING_LIMIT_MESSAGES[customCode],
        isSpendingLimitError: true,
      };
    }
  }
  const decoded = decodeContractError(diagnostic);
  if (!decoded || typeof decoded.contractCode !== "number") {
    return null;
  }

  const code = decoded.contractCode;
  const isSpendingLimitError =
    (code >= 3220 && code <= 3227) || (code >= 3250 && code <= 3253);
  const friendlyMessage =
    SPENDING_LIMIT_MESSAGES[code] ??
    `Contract rejected transaction with error #${code} (${decoded.contractErrorName ?? "Unknown"}).`;

  return {
    contractCode: code,
    contractErrorName: CUSTOM_POLICY_NAMES[code] ?? decoded.contractErrorName ?? "UnknownError",
    family: decoded.family ?? "Contract",
    message: friendlyMessage,
    isSpendingLimitError,
  };
}

export function isValidStellarDestination(address: string): boolean {
  const trimmed = address.trim();
  return (
    StrKey.isValidEd25519PublicKey(trimmed) ||
    StrKey.isValidContract(trimmed) ||
    StrKey.isValidMuxedContract(trimmed)
  );
}

export function usdcToStroops(amountUsdc: number | string): bigint {
  const raw = typeof amountUsdc === "number" ? amountUsdc.toString() : amountUsdc.trim();
  if (!/^\d+(\.\d{1,7})?$/.test(raw)) {
    throw new Error("Invalid USDC amount format (max 7 decimal places).");
  }
  const [whole, frac = ""] = raw.split(".");
  const paddedFrac = frac.padEnd(STELLAR_CONFIG.defaults.usdcDecimals, "0");
  const value = BigInt(whole) * BigInt(10 ** STELLAR_CONFIG.defaults.usdcDecimals) + BigInt(paddedFrac);
  if (value <= BigInt(0)) {
    throw new Error("USDC amount must be greater than zero.");
  }
  return value;
}

export function stroopsToUsdc(stroops: bigint): string {
  const divisor = BigInt(10 ** STELLAR_CONFIG.defaults.usdcDecimals);
  const whole = stroops / divisor;
  const frac = stroops % divisor;
  if (frac === BigInt(0)) {
    return whole.toString();
  }
  const fracStr = frac
    .toString()
    .padStart(STELLAR_CONFIG.defaults.usdcDecimals, "0")
    .replace(/0+$/, "");
  return `${whole.toString()}.${fracStr}`;
}

export function buildDailySpendingLimitParams(dailyCapUsdc: number | string) {
  const stroops = usdcToStroops(dailyCapUsdc);
  return createSpendingLimitParams(stroops, STELLAR_CONFIG.defaults.ledgersPerDay);
}

export interface PassConfigValidation {
  ok: boolean;
  errors: string[];
}

export function validatePassConfig(input: {
  label: string;
  dailyCapUsdc: number;
  signerCount: number;
  policyCount: number;
  expiryLedgersFromNow: number;
}): PassConfigValidation {
  const errors: string[] = [];
  if (!input.label.trim()) {
    errors.push("Pass label is required.");
  }
  if (!Number.isFinite(input.dailyCapUsdc) || input.dailyCapUsdc <= 0) {
    errors.push("Daily cap must be greater than zero USDC.");
  }
  if (input.signerCount < 1 || input.signerCount > MAX_SIGNERS) {
    errors.push(`Signer count must be between 1 and ${MAX_SIGNERS}.`);
  }
  if (input.policyCount < 1 || input.policyCount > MAX_POLICIES) {
    errors.push(`Policy count must be between 1 and ${MAX_POLICIES}.`);
  }
  if (!Number.isInteger(input.expiryLedgersFromNow) || input.expiryLedgersFromNow <= 0) {
    errors.push("Expiry ledger offset must be a positive integer.");
  }
  return { ok: errors.length === 0, errors };
}

/**
 * Extracts a policy/contract error when Soroban RPC wraps the outer error as
 * "HostError: Error(Auth, InvalidAction)" by inspecting diagnostic event text.
 */
export function decodePolicyErrorFromEvents(
  outerError: string,
  diagnosticEvents: ReadonlyArray<string> = []
): DecodedPolicyError | null {
  const direct = decodePolicyError(outerError);
  if (direct) return direct;

  for (const raw of diagnosticEvents) {
    const found = decodePolicyError(raw);
    if (found) return found;
    const match = raw.match(/#?(322[0-7])\b/);
    if (match) {
      return decodePolicyError(Number(match[1]));
    }
  }
  return null;
}
