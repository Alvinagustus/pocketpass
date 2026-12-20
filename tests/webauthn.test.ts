import { describe, expect, it } from "vitest";
import { compactLowSSignature } from "@/lib/webauthn-p256";

function buildDerSig(r: Uint8Array, s: Uint8Array): Uint8Array {
  const totalLen = 2 + r.length + 2 + s.length;
  const out = new Uint8Array(2 + totalLen);
  out[0] = 0x30;
  out[1] = totalLen;
  out[2] = 0x02;
  out[3] = r.length;
  out.set(r, 4);
  const sIdx = 4 + r.length;
  out[sIdx] = 0x02;
  out[sIdx + 1] = s.length;
  out.set(s, sIdx + 2);
  return out;
}

describe("WebAuthn P-256 compactLowSSignature", () => {
  it("normalizes high-S DER signatures into 64-byte low-S compact format", () => {
    const r = new Uint8Array(32).fill(0x11);
    // High S (0xffffffff... > n/2) encoded with leading 0x00 positive DER padding
    const highS = new Uint8Array(33);
    highS[0] = 0x00;
    highS.fill(0xff, 1);
    highS[32] = 0x00;

    const der = buildDerSig(r, highS);
    const compact = compactLowSSignature(der);

    expect(compact.length).toBe(64);
    expect(compact.subarray(0, 32)).toEqual(r);
    // After low-S normalization, s MUST be <= n/2 (top byte < 0x80)
    expect(compact[32]).toBeLessThan(0x80);
  });

  it("keeps already low-S signatures intact and zero-pads short r/s to 32 bytes", () => {
    const r = new Uint8Array([0x01, 0x02, 0x03]);
    const s = new Uint8Array([0x04, 0x05]);
    const der = buildDerSig(r, s);
    const compact = compactLowSSignature(der);

    expect(compact.length).toBe(64);
    expect(compact[29]).toBe(0x01);
    expect(compact[30]).toBe(0x02);
    expect(compact[31]).toBe(0x03);
    expect(compact[62]).toBe(0x04);
    expect(compact[63]).toBe(0x05);
  });

  it("rejects malformed DER signatures", () => {
    expect(() => compactLowSSignature(new Uint8Array([0x31, 0x02]))).toThrow();
  });
});
