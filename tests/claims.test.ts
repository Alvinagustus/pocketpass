import { beforeEach, describe, expect, it } from "vitest";
import {
  CLAIM_TTL_MS,
  ClaimError,
  clearMemoryClaimsForTest,
  createClaim,
  deriveKeyFingerprint,
  deriveSasCode,
  getClaim,
  resolveClaim,
  submitClaim,
} from "@/lib/claims";

const SAMPLE_PUBKEY = "04a1b2c3d4e5f6a1b2c3d4e5f6a1b2c3d4e5f6a1b2c3d4e5f6a1b2c3d4e5f6";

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

describe("2-Step Claim Handshake state machine", () => {
  it("walks PENDING_CLAIM -> PENDING_APPROVAL -> APPROVED and burns invite", async () => {
    const t0 = 1_700_000_000_000;
    const created = await createClaim(
      { label: "Ibu Weekly Pass", asset: "USDC", dailyCapUsdc: 50 },
      t0
    );
    expect(created.status).toBe("PENDING_CLAIM");
    expect(created.asset).toBe("USDC");
    expect(created.expiresAt).toBe(t0 + CLAIM_TTL_MS);

    const pendingApproval = await submitClaim(
      created.id,
      {
        publicKey: SAMPLE_PUBKEY,
        credentialId: "cred-123",
        deviceLabel: "Android Chrome",
      },
      t0 + 1000
    );
    expect(pendingApproval.status).toBe("PENDING_APPROVAL");
    expect(pendingApproval.sasCode).toBe(deriveSasCode(created.id, SAMPLE_PUBKEY));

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
      { action: "approve", contextRuleId: 3, txHash: "a".repeat(64) },
      t0 + 3000
    );
    expect(approved.status).toBe("APPROVED");
    expect(approved.contextRuleId).toBe(3);

    // Single-use burn: resolving again fails with ALREADY_BURNED
    await expect(
      resolveClaim(created.id, { action: "reject" }, t0 + 4000)
    ).rejects.toMatchObject({ code: "ALREADY_BURNED" });

    // Owner on-chain freeze records freezeTxHash without unburning invite
    const frozen = await resolveClaim(
      created.id,
      { action: "freeze", txHash: "b".repeat(64) },
      t0 + 5000
    );
    expect(frozen.frozen).toBe(true);
    expect(frozen.freezeTxHash).toBe("b".repeat(64));

    // Owner on-chain unfreeze re-adds context rule and clears frozen flag
    const unfrozen = await resolveClaim(
      created.id,
      { action: "unfreeze", contextRuleId: 4, txHash: "c".repeat(64) },
      t0 + 6000
    );
    expect(unfrozen.frozen).toBe(false);
    expect(unfrozen.contextRuleId).toBe(4);
    expect(unfrozen.txHash).toBe("c".repeat(64));
  });

  it("blocks Owner approval before recipient submits a passkey", async () => {
    const created = await createClaim({ label: "Travel Phone", dailyCapUsdc: 25 });
    await expect(
      resolveClaim(created.id, { action: "approve" })
    ).rejects.toMatchObject({ code: "INVALID_STATE" });
  });

  it("allows Owner rejection directly and burns the claim", async () => {
    const created = await createClaim({ label: "Temp Pass", dailyCapUsdc: 20 });
    const rejected = await resolveClaim(created.id, { action: "reject" });
    expect(rejected.status).toBe("REJECTED");
  });

  it("expires unapproved claims after 15-minute TTL", async () => {
    const t0 = 1_700_000_000_000;
    const created = await createClaim({ label: "Expiring Pass", dailyCapUsdc: 30 }, t0);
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
});
