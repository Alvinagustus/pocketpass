import { xdr } from "@stellar/stellar-sdk";

const P256_ORDER = BigInt(
  "0xffffffff00000000ffffffffffffffffbce6faada7179e84f3b9cac2fc632551"
);
const P256_HALF_ORDER = P256_ORDER / BigInt(2);

export function bytesToHex(bytes: Uint8Array): string {
  return Array.from(bytes)
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

export function base64UrlToBytes(input: string): Uint8Array {
  const normalized = input.replace(/-/g, "+").replace(/_/g, "/");
  const padded = normalized + "=".repeat((4 - (normalized.length % 4)) % 4);
  const binary = atob(padded);
  const out = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    out[i] = binary.charCodeAt(i);
  }
  return out;
}

function bytesToBigInt(bytes: Uint8Array): bigint {
  let result = BigInt(0);
  for (const byte of bytes) {
    result = (result << BigInt(8)) | BigInt(byte);
  }
  return result;
}

function bigIntToFixed32(value: bigint): Uint8Array {
  const hex = value.toString(16).padStart(64, "0");
  const out = new Uint8Array(32);
  for (let i = 0; i < 32; i++) {
    out[i] = parseInt(hex.slice(i * 2, i * 2 + 2), 16);
  }
  return out;
}

function toArrayBuffer(bytes: Uint8Array): ArrayBuffer {
  return bytes.buffer.slice(
    bytes.byteOffset,
    bytes.byteOffset + bytes.byteLength
  ) as ArrayBuffer;
}

/**
 * Converts an ASN.1 DER ECDSA P-256 signature from WebAuthn into compact
 * 64-byte (r || s) format with low-S normalization required by OZ v0.8.0.
 */
export function compactLowSSignature(der: Uint8Array): Uint8Array {
  if (der.length < 8 || der[0] !== 0x30) {
    throw new Error("Malformed DER signature from WebAuthn authenticator.");
  }
  if (der[2] !== 0x02) {
    throw new Error("Malformed DER signature: missing r integer.");
  }
  const rLen = der[3];
  const rBytes = der.subarray(4, 4 + rLen);
  const sTagOffset = 4 + rLen;
  if (der[sTagOffset] !== 0x02) {
    throw new Error("Malformed DER signature: missing s integer.");
  }
  const sLen = der[sTagOffset + 1];
  const sBytes = der.subarray(sTagOffset + 2, sTagOffset + 2 + sLen);

  const r = bytesToBigInt(rBytes);
  let s = bytesToBigInt(sBytes);
  if (s > P256_HALF_ORDER) {
    s = P256_ORDER - s;
  }

  const out = new Uint8Array(64);
  out.set(bigIntToFixed32(r), 0);
  out.set(bigIntToFixed32(s), 32);
  return out;
}

/**
 * Registers a real hardware-bound WebAuthn P-256 Passkey and returns its
 * exact 65-byte uncompressed secp256r1 (0x04...) public key + credentialId.
 */
export async function registerPocketPasskey(input: {
  userName: string;
  displayName: string;
}): Promise<{ credentialId: string; publicKeyHex: string }> {
  if (typeof window === "undefined" || !("PublicKeyCredential" in window)) {
    throw new Error("WebAuthn Passkeys are not supported in this browser.");
  }

  const challenge = crypto.getRandomValues(new Uint8Array(32));
  const userId = crypto.getRandomValues(new Uint8Array(16));
  const credential = (await navigator.credentials.create({
    publicKey: {
      challenge,
      rp: { name: "PocketPass" },
      user: {
        id: userId,
        name: input.userName,
        displayName: input.displayName,
      },
      pubKeyCredParams: [{ alg: -7, type: "public-key" }],
      authenticatorSelection: {
        residentKey: "preferred",
        userVerification: "required",
      },
      timeout: 60000,
    },
  })) as PublicKeyCredential | null;

  if (!credential) {
    throw new Error("Passkey registration was cancelled.");
  }

  const response = credential.response as AuthenticatorAttestationResponse;
  const spkiBuffer = response.getPublicKey?.();
  if (!spkiBuffer) {
    throw new Error(
      "Browser did not return the Passkey public key. Try Chrome, Safari, Edge, or Android Chrome."
    );
  }

  const spkiBytes = new Uint8Array(spkiBuffer);
  let rawPublicKey: Uint8Array;
  if (spkiBytes.length === 65 && spkiBytes[0] === 0x04) {
    rawPublicKey = spkiBytes;
  } else {
    const imported = await crypto.subtle.importKey(
      "spki",
      toArrayBuffer(spkiBytes),
      { name: "ECDSA", namedCurve: "P-256" },
      true,
      []
    );
    const exported = await crypto.subtle.exportKey("raw", imported);
    rawPublicKey = new Uint8Array(exported);
  }

  if (rawPublicKey.length !== 65 || rawPublicKey[0] !== 0x04) {
    throw new Error("Extracted Passkey public key is not uncompressed P-256 (65 bytes).");
  }

  return {
    credentialId: credential.id,
    publicKeyHex: bytesToHex(rawPublicKey),
  };
}

/**
 * Signs a Soroban Protocol 27 authDigest with the user's hardware Passkey and
 * encodes the OZ v0.8.0 WebAuthnSigData XDR bytes.
 */
export async function signAuthDigestWithPasskey(input: {
  authDigest: Uint8Array;
  credentialId: string;
}): Promise<Uint8Array> {
  if (typeof window === "undefined" || !("PublicKeyCredential" in window)) {
    throw new Error("WebAuthn Passkeys are not supported in this browser.");
  }

  const assertion = (await navigator.credentials.get({
    publicKey: {
      challenge: toArrayBuffer(input.authDigest),
      userVerification: "required",
      allowCredentials: [
        {
          id: toArrayBuffer(base64UrlToBytes(input.credentialId)),
          type: "public-key",
        },
      ],
      timeout: 60000,
    },
  })) as PublicKeyCredential | null;

  if (!assertion) {
    throw new Error("Passkey signing was cancelled.");
  }

  const response = assertion.response as AuthenticatorAssertionResponse;
  const authData = new Uint8Array(response.authenticatorData);
  const clientData = new Uint8Array(response.clientDataJSON);
  const derSig = new Uint8Array(response.signature);
  const compactSig = compactLowSSignature(derSig);

  const webAuthnSigVal = xdr.ScVal.scvMap([
    new xdr.ScMapEntry({
      key: xdr.ScVal.scvSymbol("authenticator_data"),
      val: xdr.ScVal.scvBytes(authData),
    }),
    new xdr.ScMapEntry({
      key: xdr.ScVal.scvSymbol("client_data"),
      val: xdr.ScVal.scvBytes(clientData),
    }),
    new xdr.ScMapEntry({
      key: xdr.ScVal.scvSymbol("signature"),
      val: xdr.ScVal.scvBytes(compactSig),
    }),
  ]);

  return new Uint8Array(webAuthnSigVal.toXDR());
}
