import { createPublicKey } from "node:crypto";
import { barrettRedc, bitLength, hex, toLimbs } from "./limbs.js";
import { hashFields, TAG } from "./hash.js";

/** RSA modulus from a PEM public key, or from a DKIM DNS TXT record ("v=DKIM1; k=rsa; p=..."). */
export function modulusFromKey(key: string): bigint {
  const p = /(?:^|;)\s*p=([^;]+)/.exec(key);
  const der = p ? Buffer.from(p[1]!.replace(/\s+/g, ""), "base64") : undefined;
  const pub = der ? createPublicKey({ key: der, format: "der", type: "spki" }) : createPublicKey(key);
  const jwk = pub.export({ format: "jwk" });
  if (jwk.kty !== "RSA" || !jwk.n) throw new Error("not an RSA key");
  if (jwk.e !== "AQAB") throw new Error("DKIM key must use exponent 65537");
  return BigInt("0x" + Buffer.from(jwk.n, "base64url").toString("hex"));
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
