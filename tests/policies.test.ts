import { describe, expect, it } from "vitest";
import {
  MAX_POLICIES,
  MAX_SIGNERS,
  buildDailySpendingLimitParams,
  decodePolicyError,
  decodePolicyErrorFromEvents,
  isValidStellarDestination,
  stroopsToUsdc,
  usdcToStroops,
  validatePassConfig,
} from "@/lib/policies";
import { parseSep7PayUri } from "@/lib/sep7";
import { STELLAR_CONFIG } from "@/lib/stellar-config";

describe("SpendingLimit policy decoding (OZ v0.8)", () => {
  it("decodes SpendingLimitExceeded (3221) from diagnostic string and code", () => {
    const fromDiag = decodePolicyError("Error(Contract, #3221)");
    expect(fromDiag).not.toBeNull();
    expect(fromDiag?.contractCode).toBe(3221);
    expect(fromDiag?.contractErrorName).toBe("SpendingLimitExceeded");
    expect(fromDiag?.isSpendingLimitError).toBe(true);

    const fromCode = decodePolicyError(3221);
    expect(fromCode?.contractCode).toBe(3221);
    expect(fromCode?.message).toMatch(/exceeds/i);
  });

  it("decodes OnlyCallContractAllowed (3227)", () => {
    const err = decodePolicyError("Error(Contract, #3227)");
    expect(err?.contractErrorName).toBe("OnlyCallContractAllowed");
    expect(err?.isSpendingLimitError).toBe(true);
  });

  it("returns null for non-contract text", () => {
    expect(decodePolicyError("network timeout")).toBeNull();
  });
});

describe("USDC stroops and SpendingLimit params", () => {
  it("converts USDC amounts accurately with 7 decimals", () => {
    expect(usdcToStroops(50)).toBe(BigInt("500000000"));
    expect(usdcToStroops("12.345")).toBe(BigInt("123450000"));
    expect(stroopsToUsdc(BigInt("500000000"))).toBe("50");
    expect(stroopsToUsdc(BigInt("123450000"))).toBe("12.345");
  });

  it("rejects zero or malformed USDC amounts", () => {
    expect(() => usdcToStroops(0)).toThrow();
    expect(() => usdcToStroops("-5")).toThrow();
    expect(() => usdcToStroops("1.12345678")).toThrow();
  });

  it("builds daily SpendingLimit params using 17280 ledgers", () => {
    const params = buildDailySpendingLimitParams(50);
    expect(params.period_ledgers).toBe(17280);
    expect(params.spending_limit).toBe(BigInt("500000000"));
  });
});

describe("Client-side guards", () => {
  it("exposes SDK limits MAX_SIGNERS=15 and MAX_POLICIES=5", () => {
    expect(MAX_SIGNERS).toBe(15);
    expect(MAX_POLICIES).toBe(5);
  });

  it("validates G... and C... Stellar addresses", () => {
    expect(isValidStellarDestination(STELLAR_CONFIG.contracts.usdcSac)).toBe(true);
    expect(isValidStellarDestination(STELLAR_CONFIG.contracts.usdcIssuer)).toBe(true);
    expect(isValidStellarDestination("INVALID")).toBe(false);
  });

  it("enforces MAX_SIGNERS and MAX_POLICIES in validatePassConfig", () => {
    expect(
      validatePassConfig({
        label: "Mom's Allowance",
        dailyCapUsdc: 50,
        signerCount: 2,
        policyCount: 1,
        expiryLedgersFromNow: 17280,
      }).ok
    ).toBe(true);

    const invalid = validatePassConfig({
      label: "",
      dailyCapUsdc: 0,
      signerCount: 16,
      policyCount: 6,
      expiryLedgersFromNow: 0,
    });
    expect(invalid.ok).toBe(false);
    expect(invalid.errors.length).toBe(5);
  });
});

describe("SEP-7 web+stellar:pay URI parser", () => {
  it("parses valid SEP-7 payment URI", () => {
    const uri = `web+stellar:pay?destination=${STELLAR_CONFIG.contracts.usdcIssuer}&amount=20&asset_code=USDC&memo=Dinner`;
    const parsed = parseSep7PayUri(uri);
    expect(parsed.destination).toBe(STELLAR_CONFIG.contracts.usdcIssuer);
    expect(parsed.amount).toBe("20");
    expect(parsed.assetCode).toBe("USDC");
    expect(parsed.memo).toBe("Dinner");
  });

  it("rejects non-SEP-7 URIs or invalid addresses", () => {
    expect(() => parseSep7PayUri("https://example.com")).toThrow();
    expect(() => parseSep7PayUri("web+stellar:pay?destination=BAD")).toThrow();
  });
});

describe("Nested Soroban diagnostic event decoding", () => {
  it("extracts #3221 when outer RPC error is Error(Auth, InvalidAction)", () => {
    const err = decodePolicyErrorFromEvents(
      "HostError: Error(Auth, InvalidAction)",
      ["policy enforce trapped: Error(Contract, #3221)"]
    );
    expect(err).not.toBeNull();
    expect(err?.contractCode).toBe(3221);
    expect(err?.contractErrorName).toBe("SpendingLimitExceeded");
  });

  it("extracts numeric 3221 code fallback from raw event text", () => {
    const err = decodePolicyErrorFromEvents(
      "HostError: Error(Auth, InvalidAction)",
      ["SpendingLimit enforce failed with code 3221"]
    );
    expect(err?.contractCode).toBe(3221);
  });

  it("returns null when neither outer error nor events contain a contract code", () => {
    expect(
      decodePolicyErrorFromEvents("HostError: Error(Auth, InvalidAction)", [
        "unrelated event",
      ])
    ).toBeNull();
  });
});
