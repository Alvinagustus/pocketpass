import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import { z } from "zod";
import { STELLAR_CONFIG, type AssetCode } from "./stellar-config";

export const CLAIM_TTL_MS = 15 * 60 * 1000; // 15 minutes
export const MAX_SAS_ATTEMPTS = 3;

export type ClaimStatus =
  | "PENDING_CLAIM"
  | "PENDING_APPROVAL"
  | "APPROVED"
  | "REJECTED"
  | "EXPIRED";

export type PassTint = "obsidian" | "cobalt" | "bronze";

export interface ClaimRecord {
  id: string;
  label: string;
  shortLabel?: string;
  tint?: PassTint;
  asset: AssetCode;
  dailyCapUsdc: number;
  validUntilLedgersFromNow: number;
  status: ClaimStatus;
  createdAt: number;
  expiresAt: number;
  vaultContractId?: string;
  // Internal auth hashes (never returned in API responses)
  ownerTokenHash?: string;
  claimSecretHash?: string;
  // Set in PENDING_APPROVAL (public data only, never private keys)
  signerType?: "webauthn" | "ed25519";
  publicKey?: string;
  credentialId?: string;
  deviceLabel?: string;
  sasCode?: string;
  sasAttempts?: number;
  sasLocked?: boolean;
  keyFingerprint?: string;
  submittedAt?: number;
  // Set when finalized/burned on-chain
  resolvedAt?: number;
  contextRuleId?: number;
  policyContractId?: string;
  validUntilLedger?: number;
  txHash?: string;
  // Set when Owner pauses/freezes a pass on-chain
  frozen?: boolean;
  freezeTxHash?: string;
}

export type PublicClaimRecord = Omit<
  ClaimRecord,
  "ownerTokenHash" | "claimSecretHash" | "sasCode" | "publicKey" | "credentialId"
>;

export type AuthorizedClaimRecord = Omit<
  ClaimRecord,
  "ownerTokenHash" | "claimSecretHash"
>;

export const CreateClaimSchema = z.object({
  vaultContractId: z.string().trim().min(16, "vaultContractId is required.").max(64).optional(),
  label: z
    .string()
    .trim()
    .min(1, "Pass label is required.")
    .max(
      STELLAR_CONFIG.defaults.maxRuleNameLength,
      `Pass label must be at most ${STELLAR_CONFIG.defaults.maxRuleNameLength} characters.`
    ),
  shortLabel: z.string().trim().max(16, "Short label must be at most 16 characters.").optional(),
  tint: z.enum(["obsidian", "cobalt", "bronze"]).default("obsidian"),
  asset: z.enum(["XLM", "USDC"]).default("XLM"),
  dailyCapUsdc: z
    .number()
    .finite()
    .min(STELLAR_CONFIG.defaults.minPassCapUsdc)
    .max(STELLAR_CONFIG.defaults.maxPassCapUsdc),
  validUntilLedgersFromNow: z
    .number()
    .int()
    .min(0)
    .max(17280 * 30)
    .default(0),
});

export const SubmitClaimSchema = z.object({
  signerType: z.enum(["webauthn", "ed25519"]).default("ed25519"),
  publicKey: z.string().trim().min(16, "Public key is required.").max(256),
  credentialId: z.string().trim().min(1).max(256).optional(),
  deviceLabel: z.string().trim().min(1, "Device label is required.").max(64),
});

export const ResolveClaimSchema = z.discriminatedUnion("action", [
  z.object({
    action: z.literal("approve"),
    vaultContractId: z.string().trim().min(16).max(64).optional(),
    contextRuleId: z.number().int().nonnegative().optional(),
    policyContractId: z.string().trim().min(16).max(64).optional(),
    validUntilLedger: z.number().int().positive().optional(),
    txHash: z.string().trim().min(16).max(128).optional(),
    sasCode: z.string().trim().regex(/^\d{4}$/, "4-digit SAS code is required."),
  }),
  z.object({
    action: z.literal("reject"),
  }),
  z.object({
    action: z.literal("freeze"),
    txHash: z.string().trim().min(16).max(128),
  }),
  z.object({
    action: z.literal("unfreeze"),
    contextRuleId: z.number().int().nonnegative(),
    txHash: z.string().trim().min(16).max(128),
  }),
  z.object({
    action: z.literal("update_limit"),
    dailyCapUsdc: z
      .number()
      .finite()
      .min(STELLAR_CONFIG.defaults.minPassCapUsdc)
      .max(STELLAR_CONFIG.defaults.maxPassCapUsdc),
    txHash: z.string().trim().min(16).max(128).optional(),
  }),
  z.object({
    action: z.literal("revoke"),
    txHash: z.string().trim().min(16).max(128).optional(),
  }),
]);

export function hashAuthToken(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}

export function verifyAuthToken(token: string | null | undefined, expectedHash: string | undefined): boolean {
  if (!token || !expectedHash) return false;
  const actualBuf = Buffer.from(hashAuthToken(token), "hex");
  const expectedBuf = Buffer.from(expectedHash, "hex");
  if (actualBuf.length !== expectedBuf.length) return false;
  return timingSafeEqual(actualBuf, expectedBuf);
}

export function sanitizeClaim(
  record: ClaimRecord,
  includeSensitive: boolean
): AuthorizedClaimRecord | PublicClaimRecord {
  const rest = { ...record };
  delete rest.ownerTokenHash;
  delete rest.claimSecretHash;
  if (includeSensitive) {
    return rest;
  }
  delete rest.sasCode;
  delete rest.publicKey;
  delete rest.credentialId;
  return rest;
}

export function deriveSasCode(claimId: string, publicKey: string): string {
  const digest = createHash("sha256")
    .update(`${claimId}||${publicKey}`)
    .digest();
  const value = digest.readUInt32BE(0) % 10000;
  return value.toString().padStart(4, "0");
}

export function deriveKeyFingerprint(publicKey: string): string {
  const hex = createHash("sha256").update(publicKey).digest("hex");
  return `${hex.slice(0, 6)}...${hex.slice(-6)}`.toUpperCase();
}

export function generateClaimId(): string {
  return randomBytes(12).toString("base64url");
}

function isExpired(record: ClaimRecord, now: number): boolean {
  return (
    (record.status === "PENDING_CLAIM" || record.status === "PENDING_APPROVAL") &&
    now > record.expiresAt
  );
}

export function materializeStatus(record: ClaimRecord, now = Date.now()): ClaimRecord {
  if (isExpired(record, now)) {
    return { ...record, status: "EXPIRED" };
  }
  return record;
}

// --- Storage layer: Upstash Redis REST with per-vault Set index, fallback in-memory ---

const memoryStore = new Map<string, ClaimRecord>();
const memoryVaultIndex = new Map<string, Set<string>>();
const memorySasAttempts = new Map<string, number>();
const REDIS_PREFIX = "pocketpass:claim:";
const REDIS_VAULT_PREFIX = "pocketpass:vault:";
const REDIS_SAS_ATTEMPTS_PREFIX = "pocketpass:sas_attempts:";

async function incrementSasAttempts(claimId: string, ttlSeconds: number): Promise<number> {
  if (hasUpstash()) {
    const key = `${REDIS_SAS_ATTEMPTS_PREFIX}${claimId}`;
    const count = Number(await upstashCommand(["INCR", key]));
    if (count === 1) {
      await upstashCommand(["EXPIRE", key, String(Math.max(60, ttlSeconds))]);
    }
    return count;
  }
  const next = (memorySasAttempts.get(claimId) ?? 0) + 1;
  memorySasAttempts.set(claimId, next);
  return next;
}

function getRedisConfig(): { url: string; token: string } | null {
  const url = process.env.UPSTASH_REDIS_REST_URL ?? process.env.KV_REST_API_URL;
  const token = process.env.UPSTASH_REDIS_REST_TOKEN ?? process.env.KV_REST_API_TOKEN;
  if (!url || !token) return null;
  return { url, token };
}

export function getClaimsPersistenceMode(): "redis" | "memory" {
  return getRedisConfig() ? "redis" : "memory";
}

function hasUpstash(): boolean {
  return getRedisConfig() !== null;
}

async function upstashCommand(command: string[]): Promise<unknown> {
  const cfg = getRedisConfig()!;
  const res = await fetch(cfg.url, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${cfg.token}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify(command),
    cache: "no-store",
  });
  if (!res.ok) {
    throw new Error(`Upstash Redis error: HTTP ${res.status}`);
  }
  const data = (await res.json()) as { result: unknown };
  return data.result;
}

async function readRecord(id: string): Promise<ClaimRecord | null> {
  if (hasUpstash()) {
    const raw = await upstashCommand(["GET", `${REDIS_PREFIX}${id}`]);
    if (typeof raw !== "string") return null;
    return JSON.parse(raw) as ClaimRecord;
  }
  return memoryStore.get(id) ?? null;
}

async function writeRecord(record: ClaimRecord): Promise<void> {
  if (hasUpstash()) {
    const ttlSeconds =
      record.status === "APPROVED"
        ? 7 * 24 * 60 * 60
        : Math.max(60, Math.ceil((record.expiresAt - Date.now()) / 1000));
    await upstashCommand([
      "SET",
      `${REDIS_PREFIX}${record.id}`,
      JSON.stringify(record),
      "EX",
      String(ttlSeconds),
    ]);
    if (record.vaultContractId) {
      const idxKey = `${REDIS_VAULT_PREFIX}${record.vaultContractId}:claims`;
      await upstashCommand(["SADD", idxKey, record.id]);
      await upstashCommand(["EXPIRE", idxKey, String(7 * 24 * 60 * 60)]);
    }
    return;
  }
  memoryStore.set(record.id, record);
  if (record.vaultContractId) {
    let set = memoryVaultIndex.get(record.vaultContractId);
    if (!set) {
      set = new Set<string>();
      memoryVaultIndex.set(record.vaultContractId, set);
    }
    set.add(record.id);
  }
}

export function clearMemoryClaimsForTest(): void {
  memoryStore.clear();
  memoryVaultIndex.clear();
}

export async function createClaim(
  input: z.input<typeof CreateClaimSchema>,
  now = Date.now(),
  ownerToken?: string
): Promise<ClaimRecord> {
  const parsed = CreateClaimSchema.parse(input);
  const record: ClaimRecord = {
    id: generateClaimId(),
    label: parsed.label,
    shortLabel: parsed.shortLabel || undefined,
    tint: parsed.tint,
    asset: parsed.asset,
    dailyCapUsdc: parsed.dailyCapUsdc,
    validUntilLedgersFromNow: parsed.validUntilLedgersFromNow,
    vaultContractId: parsed.vaultContractId,
    ownerTokenHash: ownerToken ? hashAuthToken(ownerToken) : undefined,
    status: "PENDING_CLAIM",
    createdAt: now,
    expiresAt: now + CLAIM_TTL_MS,
  };
  await writeRecord(record);
  return record;
}

export async function getClaim(id: string, now = Date.now()): Promise<ClaimRecord | null> {
  const record = await readRecord(id);
  if (!record) return null;
  const materialized = materializeStatus(record, now);
  if (materialized.status === "EXPIRED" && record.status !== "EXPIRED") {
    await writeRecord(materialized);
  }
  return materialized;
}

export async function listClaimsForVault(
  vaultContractId: string,
  ownerToken: string,
  now = Date.now()
): Promise<ClaimRecord[]> {
  let ids: string[] = [];
  if (hasUpstash()) {
    const members = (await upstashCommand([
      "SMEMBERS",
      `${REDIS_VAULT_PREFIX}${vaultContractId}:claims`,
    ])) as string[] | null;
    ids = members ?? [];
  } else {
    ids = Array.from(memoryVaultIndex.get(vaultContractId) ?? []);
  }

  if (ids.length === 0) return [];
  const records = await Promise.all(ids.map((id) => getClaim(id, now)));
  return records
    .filter(
      (r): r is ClaimRecord =>
        r !== null &&
        r.vaultContractId === vaultContractId &&
        verifyAuthToken(ownerToken, r.ownerTokenHash)
    )
    .sort((a, b) => b.createdAt - a.createdAt);
}

export async function submitClaim(
  id: string,
  input: z.input<typeof SubmitClaimSchema>,
  now = Date.now()
): Promise<{ claim: ClaimRecord; claimToken: string }> {
  const current = await getClaim(id, now);
  if (!current) {
    throw new ClaimError("NOT_FOUND", "Claim invite not found.", 404);
  }
  if (current.status === "EXPIRED") {
    throw new ClaimError("EXPIRED", "Claim invite has expired.", 410);
  }
  if (current.status !== "PENDING_CLAIM") {
    throw new ClaimError(
      "INVALID_STATE",
      `Claim cannot be submitted from status ${current.status}.`,
      409
    );
  }

  const parsed = SubmitClaimSchema.parse(input);
  const claimToken = randomBytes(24).toString("base64url");
  const updated: ClaimRecord = {
    ...current,
    status: "PENDING_APPROVAL",
    signerType: parsed.signerType,
    publicKey: parsed.publicKey,
    credentialId: parsed.credentialId,
    deviceLabel: parsed.deviceLabel,
    sasCode: deriveSasCode(current.id, parsed.publicKey),
    keyFingerprint: deriveKeyFingerprint(parsed.publicKey),
    claimSecretHash: hashAuthToken(claimToken),
    submittedAt: now,
  };
  await writeRecord(updated);
  return { claim: updated, claimToken };
}

export async function resolveClaim(
  id: string,
  input: z.input<typeof ResolveClaimSchema>,
  now = Date.now(),
  ownerToken?: string
): Promise<ClaimRecord> {
  const current = await getClaim(id, now);
  if (!current) {
    throw new ClaimError("NOT_FOUND", "Claim invite not found.", 404);
  }
  if (current.ownerTokenHash && !verifyAuthToken(ownerToken, current.ownerTokenHash)) {
    throw new ClaimError(
      "UNAUTHORIZED",
      "Valid owner auth token is required to modify this pass.",
      401
    );
  }
  if (current.status === "EXPIRED") {
    throw new ClaimError("EXPIRED", "Claim invite has expired.", 410);
  }
  const parsed = ResolveClaimSchema.parse(input);
  if (parsed.action === "freeze") {
    if (current.status !== "APPROVED") {
      throw new ClaimError(
        "INVALID_STATE",
        "Only an approved pass can be frozen on-chain.",
        409
      );
    }
    const frozenRecord: ClaimRecord = {
      ...current,
      frozen: true,
      freezeTxHash: parsed.txHash,
    };
    await writeRecord(frozenRecord);
    return frozenRecord;
  }
  if (parsed.action === "unfreeze") {
    if (current.status !== "APPROVED") {
      throw new ClaimError(
        "INVALID_STATE",
        "Only an approved pass can be unfrozen on-chain.",
        409
      );
    }
    const unfrozenRecord: ClaimRecord = {
      ...current,
      frozen: false,
      contextRuleId: parsed.contextRuleId,
      txHash: parsed.txHash,
      freezeTxHash: undefined,
    };
    await writeRecord(unfrozenRecord);
    return unfrozenRecord;
  }
  if (parsed.action === "update_limit") {
    if (current.status !== "APPROVED") {
      throw new ClaimError(
        "INVALID_STATE",
        "Only an approved pass can update its daily limit.",
        409
      );
    }
    const updatedLimitRecord: ClaimRecord = {
      ...current,
      dailyCapUsdc: parsed.dailyCapUsdc,
      txHash: parsed.txHash ?? current.txHash,
    };
    await writeRecord(updatedLimitRecord);
    return updatedLimitRecord;
  }
  if (parsed.action === "revoke") {
    if (current.status !== "APPROVED") {
      throw new ClaimError(
        "INVALID_STATE",
        "Only an approved pass can be deleted.",
        409
      );
    }
    const revokedRecord: ClaimRecord = {
      ...current,
      status: "REJECTED",
      frozen: true,
      freezeTxHash: parsed.txHash ?? current.freezeTxHash,
      resolvedAt: now,
    };
    await writeRecord(revokedRecord);
    return revokedRecord;
  }
  if (current.sasLocked && parsed.action === "approve") {
    throw new ClaimError(
      "SAS_LOCKED",
      "Too many failed SAS verification attempts. Invite has been locked.",
      423
    );
  }
  if (current.status === "APPROVED" || current.status === "REJECTED") {
    throw new ClaimError(
      "ALREADY_BURNED",
      "This invite link has already been used and burned.",
      409
    );
  }

  if (parsed.action === "approve") {
    if (current.status !== "PENDING_APPROVAL") {
      throw new ClaimError(
        "INVALID_STATE",
        "Cannot approve a claim before the recipient submits their passkey.",
        409
      );
    }
    const providedBuf = Buffer.from(parsed.sasCode, "utf8");
    const expectedBuf = Buffer.from(current.sasCode ?? "", "utf8");
    const match =
      providedBuf.length === expectedBuf.length &&
      timingSafeEqual(providedBuf, expectedBuf);
    if (!match) {
      const attempts = await incrementSasAttempts(
        current.id,
        Math.ceil((current.expiresAt - now) / 1000)
      );
      if (attempts >= MAX_SAS_ATTEMPTS) {
        await writeRecord({
          ...current,
          sasAttempts: attempts,
          sasLocked: true,
          status: "REJECTED",
          resolvedAt: now,
        });
        throw new ClaimError(
          "SAS_LOCKED",
          "Too many failed SAS verification attempts. Invite locked and burned.",
          423
        );
      }
      await writeRecord({
        ...current,
        sasAttempts: attempts,
      });
      throw new ClaimError(
        "SAS_MISMATCH",
        `SAS code mismatch (${attempts}/${MAX_SAS_ATTEMPTS} attempts).`,
        400
      );
    }
    const updated: ClaimRecord = {
      ...current,
      status: "APPROVED",
      resolvedAt: now,
      vaultContractId: parsed.vaultContractId ?? current.vaultContractId,
      contextRuleId: parsed.contextRuleId,
      policyContractId: parsed.policyContractId,
      validUntilLedger: parsed.validUntilLedger,
      txHash: parsed.txHash,
    };
    await writeRecord(updated);
    return updated;
  }

  const rejected: ClaimRecord = {
    ...current,
    status: "REJECTED",
    resolvedAt: now,
  };
  await writeRecord(rejected);
  return rejected;
}

export class ClaimError extends Error {
  constructor(
    public readonly code:
      | "NOT_FOUND"
      | "EXPIRED"
      | "INVALID_STATE"
      | "ALREADY_BURNED"
      | "UNAUTHORIZED"
      | "SAS_MISMATCH"
      | "SAS_LOCKED",
    message: string,
    public readonly httpStatus: number
  ) {
    super(message);
    this.name = "ClaimError";
  }
}
