import { base64ToBytes, rsaFromSpki } from "./bytes";
import { barrettRedc, bitLength, hex, toLimbs } from "./limbs";
import { hashFields, TAG } from "./hash";

/** DER (SPKI) bytes of a PEM public key, or of a DKIM DNS TXT record ("v=DKIM1; k=rsa; p=..."). */
export function publicKeyDer(key: string): Uint8Array {
  const p = /(?:^|;)\s*p=([^;]+)/.exec(key);
  const pem = /-----BEGIN PUBLIC KEY-----([\s\S]+?)-----END PUBLIC KEY-----/.exec(key);
  const b64 = p?.[1] ?? pem?.[1];
  if (!b64) throw new Error("expected a PEM public key or a DKIM TXT record with p=");
  return base64ToBytes(b64);
}

/** RSA modulus from a PEM public key or a DKIM DNS TXT record. */
export function modulusFromKey(key: string): bigint {
  const { n, e } = rsaFromSpki(publicKeyDer(key));
  if (e !== 65537n) throw new Error("DKIM key must use exponent 65537");
  return n;
}

export interface KeyLimbs {
  bits: 1024 | 2048;
  modulus: bigint[];
  redc: bigint[];
}

export function keyLimbs(modulus: bigint): KeyLimbs {
  const bits = bitLength(modulus);
  if (bits !== 2048 && bits !== 1024) throw new Error(`unsupported key size ${bits}`);
  const count = bits === 2048 ? 18 : 9;
  return { bits, modulus: toLimbs(modulus, count), redc: toLimbs(barrettRedc(modulus), count) };
}

/** key_hash as the circuit outputs it and the registry stores it. */
export function keyHash(modulus: bigint): bigint {
  const k = keyLimbs(modulus);
  return hashFields(TAG.KEY, [BigInt(k.bits), ...k.modulus, ...k.redc]);
}

export { hex };

/**
 * The alert's nullifier exactly as the circuit outputs it: a Poseidon hash of the DKIM
 * signature limbs (CLAUDE.md 4.1 hardening #8). Lets Teller ask the verifier whether an
 * email was already used before spending time proving it.
 */
export function nullifierFromSignatureLimbs(signature: Array<string | bigint>): bigint {
  return hashFields(TAG.NULLIFIER, signature.map((l) => BigInt(l)));
}
