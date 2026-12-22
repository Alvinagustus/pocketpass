import { beforeEach, describe, expect, it } from "vitest";
import {
  CLAIM_TTL_MS,
  ClaimError,
  clearMemoryClaimsForTest,
  createClaim,
  deriveKeyFingerprint,
  deriveSasCode,
  getClaim,
  listClaimsForVault,
  resolveClaim,
  sanitizeClaim,
  submitClaim,
} from "@/lib/claims";

const SAMPLE_PUBKEY = "04a1b2c3d4e5f6a1b2c3d4e5f6a1b2c3d4e5f6a1b2c3d4e5f6a1b2c3d4e5f6";
const SAMPLE_VAULT = "CBOG7X7FRJ2KFINWRFTMMNBAXGRYDBWEVLC4RG7JHG2LFMDAZPRB6UWU";
const OWNER_TOKEN = "owner-token-secret-value-at-least-24-chars";
const WRONG_TOKEN = "wrong-token-secret-value-at-least-24-chars";

beforeEach(() => {
  clearMemoryClaimsForTest();
});

describe("2-Step Owner Approval SAS code", () => {
  it("derives a deterministic 4-digit zero-padded code", () => {
    const first = deriveSasCode("claim-abc", SAMPLE_PUBKEY);
    const second = deriveSasCode("claim-abc", SAMPLE_PUBKEY);
    expect(first).toBe(second);
    expect(first).toMatch(/^\d{4}$/);
  });

  it("changes code when claimId or publicKey changes", () => {
    const a = deriveSasCode("claim-1", SAMPLE_PUBKEY);
    const b = deriveSasCode("claim-2", SAMPLE_PUBKEY);
    expect(a).not.toBe(b);
  });

  it("derives a readable uppercase key fingerprint", () => {
    const fp = deriveKeyFingerprint(SAMPLE_PUBKEY);
    expect(fp).toMatch(/^[A-F0-9]{6}\.\.\.[A-F0-9]{6}$/);
  });
});

describe("2-Step Claim Handshake state machine & Owner Auth", () => {
  it("walks PENDING_CLAIM -> PENDING_APPROVAL -> APPROVED -> FREEZE -> UNFREEZE with auth", async () => {
    const t0 = 1_700_000_000_000;
    const created = await createClaim(
      { label: "Ibu Weekly Pass", asset: "USDC", dailyCapUsdc: 50, vaultContractId: SAMPLE_VAULT },
      t0,
      OWNER_TOKEN
    );
    expect(created.status).toBe("PENDING_CLAIM");
    expect(created.asset).toBe("USDC");
    expect(created.expiresAt).toBe(t0 + CLAIM_TTL_MS);

    // Scoped list only returns claims for matching vault + owner token
    expect(await listClaimsForVault(SAMPLE_VAULT, OWNER_TOKEN, t0)).toHaveLength(1);
    expect(await listClaimsForVault(SAMPLE_VAULT, WRONG_TOKEN, t0)).toHaveLength(0);

    const { claim: pendingApproval, claimToken } = await submitClaim(
      created.id,
      {
        publicKey: SAMPLE_PUBKEY,
        credentialId: "cred-123",
        deviceLabel: "Android Chrome",
      },
      t0 + 1000
    );
    expect(claimToken.length).toBeGreaterThanOrEqual(24);
    expect(pendingApproval.status).toBe("PENDING_APPROVAL");
    expect(pendingApproval.sasCode).toBe(deriveSasCode(created.id, SAMPLE_PUBKEY));

    // Public sanitization hides sasCode, publicKey, and internal auth hashes
    const publicView = sanitizeClaim(pendingApproval, false) as Record<string, unknown>;
    expect(publicView.sasCode).toBeUndefined();
    expect(publicView.publicKey).toBeUndefined();
    expect(publicView.ownerTokenHash).toBeUndefined();
    expect(publicView.claimSecretHash).toBeUndefined();

    // Unauthorized Owner token is rejected with 401
    await expect(
      resolveClaim(created.id, { action: "reject" }, t0 + 2000, WRONG_TOKEN)
    ).rejects.toMatchObject({ code: "UNAUTHORIZED", httpStatus: 401 });

    // Re-submitting after PENDING_APPROVAL is rejected
    await expect(
      submitClaim(
        created.id,
        { publicKey: SAMPLE_PUBKEY, deviceLabel: "Attacker" },
        t0 + 2000
      )
    ).rejects.toBeInstanceOf(ClaimError);

    const approved = await resolveClaim(
      created.id,
      {
        action: "approve",
        sasCode: pendingApproval.sasCode!,
        contextRuleId: 3,
        txHash: "a".repeat(64),
      },
      t0 + 3000,
      OWNER_TOKEN
    );
    expect(approved.status).toBe("APPROVED");
    expect(approved.contextRuleId).toBe(3);

    // Single-use burn: resolving again fails with ALREADY_BURNED
    await expect(
      resolveClaim(created.id, { action: "reject" }, t0 + 4000, OWNER_TOKEN)
    ).rejects.toMatchObject({ code: "ALREADY_BURNED" });

    // Owner on-chain freeze & unfreeze
    const frozen = await resolveClaim(
      created.id,
      { action: "freeze", txHash: "b".repeat(64) },
      t0 + 5000,
      OWNER_TOKEN
    );
    expect(frozen.frozen).toBe(true);
    expect(frozen.freezeTxHash).toBe("b".repeat(64));

    const unfrozen = await resolveClaim(
      created.id,
      { action: "unfreeze", contextRuleId: 4, txHash: "c".repeat(64) },
      t0 + 6000,
      OWNER_TOKEN
    );
    expect(unfrozen.frozen).toBe(false);
    expect(unfrozen.contextRuleId).toBe(4);
    expect(unfrozen.txHash).toBe("c".repeat(64));
  });

  it("blocks Owner approval before recipient submits a passkey", async () => {
    const created = await createClaim(
      { label: "Travel Phone", dailyCapUsdc: 25, vaultContractId: SAMPLE_VAULT },
      Date.now(),
      OWNER_TOKEN
    );
    await expect(
      resolveClaim(
        created.id,
        { action: "approve", sasCode: "0000" },
        Date.now(),
        OWNER_TOKEN
      )
    ).rejects.toMatchObject({ code: "INVALID_STATE" });
  });

  it("allows Owner rejection directly and burns the claim", async () => {
    const created = await createClaim(
      { label: "Temp Pass", dailyCapUsdc: 20, vaultContractId: SAMPLE_VAULT },
      Date.now(),
      OWNER_TOKEN
    );
    const rejected = await resolveClaim(created.id, { action: "reject" }, Date.now(), OWNER_TOKEN);
    expect(rejected.status).toBe("REJECTED");
  });

  it("expires unapproved claims after 15-minute TTL", async () => {
    const t0 = 1_700_000_000_000;
    const created = await createClaim(
      { label: "Expiring Pass", dailyCapUsdc: 30, vaultContractId: SAMPLE_VAULT },
      t0,
      OWNER_TOKEN
    );
    const expired = await getClaim(created.id, t0 + CLAIM_TTL_MS + 1);
    expect(expired?.status).toBe("EXPIRED");

    await expect(
      submitClaim(
        created.id,
        { publicKey: SAMPLE_PUBKEY, deviceLabel: "Late Device" },
        t0 + CLAIM_TTL_MS + 1
      )
    ).rejects.toMatchObject({ code: "EXPIRED" });
  });

  it("locks and burns claim after 3 failed SAS verification attempts", async () => {
    const t0 = 1_700_000_000_000;
    const created = await createClaim(
      { label: "SAS Guard", asset: "XLM", dailyCapUsdc: 5, vaultContractId: SAMPLE_VAULT },
      t0,
      OWNER_TOKEN
    );
    const { claim: pending } = await submitClaim(
      created.id,
      { publicKey: SAMPLE_PUBKEY, deviceLabel: "Judge Browser" },
      t0 + 1000
    );
    const wrongCode = pending.sasCode === "0000" ? "9999" : "0000";

    // Strike 1
    await expect(
      resolveClaim(created.id, { action: "approve", sasCode: wrongCode }, t0 + 2000, OWNER_TOKEN)
    ).rejects.toMatchObject({ code: "SAS_MISMATCH", httpStatus: 400 });

    // Strike 2
    await expect(
      resolveClaim(created.id, { action: "approve", sasCode: wrongCode }, t0 + 3000, OWNER_TOKEN)
    ).rejects.toMatchObject({ code: "SAS_MISMATCH", httpStatus: 400 });

    // Strike 3 locks and burns
    await expect(
      resolveClaim(created.id, { action: "approve", sasCode: wrongCode }, t0 + 4000, OWNER_TOKEN)
    ).rejects.toMatchObject({ code: "SAS_LOCKED", httpStatus: 423 });

    const locked = await getClaim(created.id, t0 + 5000);
    expect(locked?.status).toBe("REJECTED");
    expect(locked?.sasLocked).toBe(true);

    // Even the correct SAS code cannot approve after lockout
    await expect(
      resolveClaim(
        created.id,
        { action: "approve", sasCode: pending.sasCode! },
        t0 + 6000,
        OWNER_TOKEN
      )
    ).rejects.toMatchObject({ code: "SAS_LOCKED", httpStatus: 423 });
  });

  it("approves cleanly when the matching 4-digit SAS code is supplied", async () => {
    const t0 = 1_700_000_000_000;
    const created = await createClaim(
      { label: "SAS Match", asset: "XLM", dailyCapUsdc: 5, vaultContractId: SAMPLE_VAULT },
      t0,
      OWNER_TOKEN
    );
    const { claim: pending } = await submitClaim(
      created.id,
      { publicKey: SAMPLE_PUBKEY, deviceLabel: "Judge Browser" },
      t0 + 1000
    );
    const approved = await resolveClaim(
      created.id,
      { action: "approve", sasCode: pending.sasCode!, contextRuleId: 1, txHash: "d".repeat(64) },
      t0 + 2000,
      OWNER_TOKEN
    );
    expect(approved.status).toBe("APPROVED");
  });
});
