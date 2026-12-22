import { StrKey } from "@stellar/stellar-sdk";

/**
 * Derives a deterministic u64 mux ID from a Smart Account ContextRule ID
 * for Protocol 30 CAP-84 muxed contract (W...) top-up routing.
 */
export function derivePassMuxId(contextRuleId: number): bigint {
  if (!Number.isInteger(contextRuleId) || contextRuleId < 0) {
    throw new Error("contextRuleId must be a non-negative integer.");
  }
  return BigInt(Math.max(1, contextRuleId));
}

/**
 * Encodes a (vaultContractId C..., muxId u64) pair into a Protocol 30 CAP-84 W... address.
 */
export function encodePassMuxedAddress(vaultContractId: string, muxId: bigint): string {
  const trimmed = vaultContractId.trim();
  if (!StrKey.isValidContract(trimmed)) {
    throw new Error("vaultContractId must be a valid Stellar C... contract address.");
  }
  if (muxId < BigInt(0) || muxId > BigInt("18446744073709551615")) {
    throw new Error("muxId must fit within an unsigned 64-bit integer.");
  }

  const contractBytes = StrKey.decodeContract(trimmed);
  const raw = new Uint8Array(40);
  raw.set(contractBytes, 0);
  new DataView(raw.buffer, raw.byteOffset, raw.byteLength).setBigUint64(32, muxId, false);
  return StrKey.encodeMuxedContract(raw);
}

/**
 * Decodes a Protocol 30 CAP-84 W... muxed contract address back into its C... contract and muxId.
 */
export function decodePassMuxedAddress(wAddress: string): {
  vaultContractId: string;
  muxId: bigint;
} {
  const trimmed = wAddress.trim();
  if (!StrKey.isValidMuxedContract(trimmed)) {
    throw new Error("Invalid Protocol 30 CAP-84 W... muxed contract address.");
  }

  const raw = StrKey.decodeMuxedContract(trimmed);
  const vaultContractId = StrKey.encodeContract(raw.subarray(0, 32));
  const muxId = new DataView(raw.buffer, raw.byteOffset, raw.byteLength).getBigUint64(32, false);
  return { vaultContractId, muxId };
}

export function isValidPassMuxedAddress(address: string): boolean {
  return StrKey.isValidMuxedContract(address.trim());
}
