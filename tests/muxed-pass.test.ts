import { describe, expect, it } from "vitest";
import {
  decodePassMuxedAddress,
  derivePassMuxId,
  encodePassMuxedAddress,
  isValidPassMuxedAddress,
} from "@/lib/muxed-pass";
import { decodePolicyError, isValidStellarDestination } from "@/lib/policies";

const SAMPLE_VAULT = "CAVBF4GCGQEHN2SPOGATCJ5Y3RQYZSSCHKQMK6765P3G6BWRUXC24A5J";

describe("Protocol 30 CAP-84 muxed pass addresses (W...)", () => {
  it("encodes and decodes (vaultContractId, muxId) round-trip", () => {
    const muxId = derivePassMuxId(3);
    const wAddr = encodePassMuxedAddress(SAMPLE_VAULT, muxId);
    expect(wAddr.startsWith("W")).toBe(true);
    expect(isValidPassMuxedAddress(wAddr)).toBe(true);

    const decoded = decodePassMuxedAddress(wAddr);
    expect(decoded.vaultContractId).toBe(SAMPLE_VAULT);
    expect(decoded.muxId).toBe(BigInt(3));
  });

  it("produces distinct W... addresses for distinct rule IDs", () => {
    const w1 = encodePassMuxedAddress(SAMPLE_VAULT, derivePassMuxId(1));
    const w2 = encodePassMuxedAddress(SAMPLE_VAULT, derivePassMuxId(2));
    expect(w1).not.toBe(w2);
  });

  it("is accepted by isValidStellarDestination", () => {
    const wAddr = encodePassMuxedAddress(SAMPLE_VAULT, BigInt(42));
    expect(isValidStellarDestination(wAddr)).toBe(true);
  });

  it("decodes PausableSpendingLimit v2 contract errors (3250..3253)", () => {
    expect(decodePolicyError(3250)?.contractErrorName).toBe("PassPaused");
    expect(decodePolicyError(3251)?.contractErrorName).toBe("PerTxLimitExceeded");
    expect(decodePolicyError(3252)?.contractErrorName).toBe("RecipientNotAllowed");
    expect(decodePolicyError(3253)?.contractErrorName).toBe("InvalidPerTxLimit");
  });
});
