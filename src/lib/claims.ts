import { createHash, randomBytes } from "node:crypto";
import { z } from "zod";
import { STELLAR_CONFIG, type AssetCode } from "./stellar-config";

export const CLAIM_TTL_MS = 15 * 60 * 1000; // 15 minutes

export type ClaimStatus =
  | "PENDING_CLAIM"
  | "PENDING_APPROVAL"
  | "APPROVED"
  | "REJECTED"
  | "EXPIRED";

export interface ClaimRecord {
  id: string;
  label: string;
  asset: AssetCode;
  dailyCapUsdc: number;
  validUntilLedgersFromNow: number;
  status: ClaimStatus;
  createdAt: number;
  expiresAt: number;
  // Set in PENDING_APPROVAL (public data only, never private keys)
  signerType?: "webauthn" | "ed25519";
  publicKey?: string;
  credentialId?: string;
  deviceLabel?: string;
  sasCode?: string;
  keyFingerprint?: string;
  submittedAt?: number;
  // Set when finalized/burned on-chain
  resolvedAt?: number;
  vaultContractId?: string;
  contextRuleId?: number;
  txHash?: string;
  // Set when Owner executes real remove_context_rule on-chain
  frozen?: boolean;
  freezeTxHash?: string;
}

export const CreateClaimSchema = z.object({
  label: z
    .string()
    .trim()
    .min(1, "Pass label is required.")
    .max(
      STELLAR_CONFIG.defaults.maxRuleNameLength,
      `Pass label must be at most ${STELLAR_CONFIG.defaults.maxRuleNameLength} characters (on-chain ContextRule limit).`
    ),
  asset: z.enum(["XLM", "USDC"]).default("XLM"),
  dailyCapUsdc: z
    .number()
    .finite()
    .min(STELLAR_CONFIG.defaults.minPassCapUsdc)
    .max(STELLAR_CONFIG.defaults.maxPassCapUsdc),
  validUntilLedgersFromNow: z
    .number()
    .int()
    .positive()
    .max(17280 * 30)
    .default(STELLAR_CONFIG.defaults.ledgersPerDay),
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
    txHash: z.string().trim().min(16).max(128).optional(),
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
]);

/**
 * Derives a deterministic 4-digit SAS verification code from claimId || publicKey.
 * Uses SHA-256 mod 10000 and pads with leading zeros (e.g. "0482").
 */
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

// --- Storage layer: optional Upstash Redis REST, fallback to in-memory Map ---

const memoryStore = new Map<string, ClaimRecord>();
const REDIS_PREFIX = "pocketpass:claim:";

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
  const url = cfg.url;
  const token = cfg.token;
  const res = await fetch(url, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${token}`,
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
    return;
  }
  memoryStore.set(record.id, record);
}

export function clearMemoryClaimsForTest(): void {
  memoryStore.clear();
}

export async function createClaim(
  input: z.input<typeof CreateClaimSchema>,
  now = Date.now()
): Promise<ClaimRecord> {
  const parsed = CreateClaimSchema.parse(input);
  const record: ClaimRecord = {
    id: generateClaimId(),
    label: parsed.label,
    asset: parsed.asset,
    dailyCapUsdc: parsed.dailyCapUsdc,
    validUntilLedgersFromNow: parsed.validUntilLedgersFromNow,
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

export async function listClaims(now = Date.now()): Promise<ClaimRecord[]> {
  if (hasUpstash()) {
    const keys = (await upstashCommand(["KEYS", `${REDIS_PREFIX}*`])) as string[] | null;
    if (!keys || keys.length === 0) return [];
    const records = await Promise.all(
      keys.map(async (key) => {
        const raw = await upstashCommand(["GET", key]);
        return typeof raw === "string" ? materializeStatus(JSON.parse(raw) as ClaimRecord, now) : null;
      })
    );
    return records
      .filter((r): r is ClaimRecord => r !== null)
      .sort((a, b) => b.createdAt - a.createdAt);
  }
  return Array.from(memoryStore.values())
    .map((r) => materializeStatus(r, now))
    .sort((a, b) => b.createdAt - a.createdAt);
}

export async function submitClaim(
  id: string,
  input: z.input<typeof SubmitClaimSchema>,
  now = Date.now()
): Promise<ClaimRecord> {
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
  const updated: ClaimRecord = {
    ...current,
    status: "PENDING_APPROVAL",
    signerType: parsed.signerType,
    publicKey: parsed.publicKey,
    credentialId: parsed.credentialId,
    deviceLabel: parsed.deviceLabel,
    sasCode: deriveSasCode(current.id, parsed.publicKey),
    keyFingerprint: deriveKeyFingerprint(parsed.publicKey),
    submittedAt: now,
  };
  await writeRecord(updated);
  return updated;
}

export async function resolveClaim(
  id: string,
  input: z.input<typeof ResolveClaimSchema>,
  now = Date.now()
): Promise<ClaimRecord> {
  const current = await getClaim(id, now);
  if (!current) {
    throw new ClaimError("NOT_FOUND", "Claim invite not found.", 404);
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
    const updated: ClaimRecord = {
      ...current,
      status: "APPROVED",
      resolvedAt: now,
      vaultContractId: parsed.vaultContractId,
      contextRuleId: parsed.contextRuleId,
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
    public readonly code: "NOT_FOUND" | "EXPIRED" | "INVALID_STATE" | "ALREADY_BURNED",
    message: string,
    public readonly httpStatus: number
  ) {
    super(message);
    this.name = "ClaimError";
  }
}
