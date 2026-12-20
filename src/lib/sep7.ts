import { isValidStellarDestination } from "./policies";

export interface Sep7PayRequest {
  destination: string;
  amount?: string;
  assetCode?: string;
  assetIssuer?: string;
  memo?: string;
  memoType?: string;
}

/**
 * Parses a Stellar SEP-7 `web+stellar:pay?...` URI for safe recipient & amount prefill.
 */
export function parseSep7PayUri(uri: string): Sep7PayRequest {
  const trimmed = uri.trim();
  if (!trimmed.startsWith("web+stellar:pay")) {
    throw new Error("URI must start with web+stellar:pay");
  }

  const queryIndex = trimmed.indexOf("?");
  if (queryIndex === -1) {
    throw new Error("Missing SEP-7 query parameters");
  }

  const params = new URLSearchParams(trimmed.slice(queryIndex + 1));
  const destination = params.get("destination")?.trim() ?? "";
  if (!destination || !isValidStellarDestination(destination)) {
    throw new Error("SEP-7 destination is not a valid Stellar G... or C... address");
  }

  const amount = params.get("amount")?.trim() || undefined;
  if (amount !== undefined && (!/^\d+(\.\d{1,7})?$/.test(amount) || Number(amount) <= 0)) {
    throw new Error("SEP-7 amount must be a positive number with up to 7 decimals");
  }

  return {
    destination,
    amount,
    assetCode: params.get("asset_code")?.trim() || undefined,
    assetIssuer: params.get("asset_issuer")?.trim() || undefined,
    memo: params.get("memo")?.trim() || undefined,
    memoType: params.get("memo_type")?.trim() || undefined,
  };
}
