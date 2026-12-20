import {
  SmartAccountKit,
  SpendingLimitPolicyClient,
  createCallContractContext,
  createEd25519Signer,
  createSpendingLimitParams,
  createWebAuthnSigner,
  type ContractSigner,
  type SpendingLimitData,
} from "smart-account-kit";
import { STELLAR_CONFIG } from "./stellar-config";
import { usdcToStroops } from "./policies";

export interface PocketPassRuleDraft {
  label: string;
  dailyCapUsdc: number;
  validUntilLedger?: number;
  signerType: "webauthn" | "ed25519";
  publicKeyHex: string;
  credentialId?: string;
}

export interface ContextRuleAuditSnapshot {
  contractId: string;
  contextRuleId: number;
  contextType: "CallContract(USDC_SAC)";
  targetContract: string;
  policyContract: string;
  label: string;
  dailyCapUsdc: number;
  periodLedgers: number;
  authDigestScheme: "protocol-27-context-rule-bound";
  validUntilLedger?: number;
}

export function createPocketPassKit(relayerProxyUrl = "/api/relay"): SmartAccountKit {
  return new SmartAccountKit({
    rpcUrl: STELLAR_CONFIG.rpcUrl,
    networkPassphrase: STELLAR_CONFIG.networkPassphrase,
    accountWasmHash: STELLAR_CONFIG.accountWasmHash,
    webauthnVerifierAddress: STELLAR_CONFIG.contracts.webauthnVerifier,
    ed25519VerifierAddress: STELLAR_CONFIG.contracts.ed25519Verifier,
    relayerUrl: relayerProxyUrl,
  } as ConstructorParameters<typeof SmartAccountKit>[0]);
}

function hexToBytes(hex: string): Uint8Array {
  const clean = hex.replace(/^0x/i, "").trim();
  if (clean.length % 2 !== 0 || !/^[0-9a-fA-F]+$/.test(clean)) {
    throw new Error("Invalid hex public key.");
  }
  const bytes = new Uint8Array(clean.length / 2);
  for (let i = 0; i < clean.length; i += 2) {
    bytes[i / 2] = parseInt(clean.slice(i, i + 2), 16);
  }
  return bytes;
}

export function buildSignerFromClaim(input: {
  signerType: "webauthn" | "ed25519";
  publicKeyHex: string;
  credentialId?: string;
}): ContractSigner {
  const publicKeyBytes = hexToBytes(input.publicKeyHex);
  if (input.signerType === "webauthn") {
    if (!input.credentialId) {
      throw new Error("WebAuthn signer requires a credentialId.");
    }
    return createWebAuthnSigner(
      STELLAR_CONFIG.contracts.webauthnVerifier,
      publicKeyBytes,
      input.credentialId
    );
  }
  return createEd25519Signer(
    STELLAR_CONFIG.contracts.ed25519Verifier,
    publicKeyBytes
  );
}

/**
 * Prepares the exact OpenZeppelin v0.8 ContextRule payload for Owner approval.
 * Binds CallContract(USDC_SAC) + SpendingLimit policy + recipient signer.
 */
export function buildSpendingLimitRulePayload(draft: PocketPassRuleDraft) {
  const contextType = createCallContractContext(STELLAR_CONFIG.contracts.usdcSac);
  const signer = buildSignerFromClaim({
    signerType: draft.signerType,
    publicKeyHex: draft.publicKeyHex,
    credentialId: draft.credentialId,
  });
  const params = createSpendingLimitParams(
    usdcToStroops(draft.dailyCapUsdc),
    STELLAR_CONFIG.defaults.ledgersPerDay
  );
  const policies = new Map<string, unknown>([
    [STELLAR_CONFIG.contracts.spendingLimit, params],
  ]);

  return {
    contextType,
    name: draft.label,
    signers: [signer],
    policies,
    validUntil: draft.validUntilLedger,
  };
}

/**
 * Simulates getSpendingLimitData on Testnet for a given Smart Account rule.
 */
export async function fetchSpendingLimitState(
  kit: SmartAccountKit,
  contextRuleId: number
): Promise<SpendingLimitData | null> {
  try {
    const client = kit.policyClients?.spendingLimit?.(
      STELLAR_CONFIG.contracts.spendingLimit
    ) as SpendingLimitPolicyClient | undefined;
    if (!client) return null;
    return await client.getSpendingLimitData(contextRuleId);
  } catch {
    return null;
  }
}

export function buildAuditSnapshot(input: {
  contractId: string;
  contextRuleId: number;
  label: string;
  dailyCapUsdc: number;
  validUntilLedger?: number;
}): ContextRuleAuditSnapshot {
  return {
    contractId: input.contractId,
    contextRuleId: input.contextRuleId,
    contextType: "CallContract(USDC_SAC)",
    targetContract: STELLAR_CONFIG.contracts.usdcSac,
    policyContract: STELLAR_CONFIG.contracts.spendingLimit,
    label: input.label,
    dailyCapUsdc: input.dailyCapUsdc,
    periodLedgers: STELLAR_CONFIG.defaults.ledgersPerDay,
    authDigestScheme: "protocol-27-context-rule-bound",
    validUntilLedger: input.validUntilLedger,
  };
}
