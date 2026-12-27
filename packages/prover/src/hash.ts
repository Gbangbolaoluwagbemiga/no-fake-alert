import { BarretenbergSync } from "@aztec-foundation/bb.js";

/** Domain tags. Must equal circuits/lib/src/hash.nr. */
export const TAG = {
  KEY: 1n,
  DKIM_DOMAIN: 2n,
  FROM_DOMAIN: 3n,
  TO_ADDRESS: 4n,
  NULLIFIER: 5n,
  NAME: 6n,
  SESSION_ID: 7n,
  ACCOUNT_HOLDER: 8n,
} as const;

let api: BarretenbergSync | undefined;

/** Loads Barretenberg's wasm once; call before any hash function. */
export async function initHasher(): Promise<void> {
  api ??= await BarretenbergSync.initSingleton();
}

/** A field element as bb.js 6.x serialises it: 32 bytes, big-endian. */
function fieldBytes(v: bigint): Uint8Array {
  const out = new Uint8Array(32);
  for (let i = 31, x = v; i >= 0; i--, x >>= 8n) out[i] = Number(x & 0xffn);
  return out;
}

function poseidon2(values: bigint[]): bigint {
  if (!api) throw new Error("call initHasher() first");
  const { hash } = api.poseidon2Hash({ inputs: values.map(fieldBytes) });
  return hash.reduce((acc, b) => (acc << 8n) | BigInt(b), 0n);
}

/** Packs bytes into `fields` field elements, 31 bytes each, big-endian, zero-padded to `maxLen` (same as pack_bytes in Noir). */
export function packBytes(bytes: Uint8Array, maxLen: number, fields: number): bigint[] {
  if (bytes.length > maxLen) throw new Error("string longer than the circuit allows");
  if (fields * 31 < maxLen) throw new Error("not enough fields");
  const padded = new Uint8Array(maxLen);
  padded.set(bytes);
  const out: bigint[] = [];
  for (let i = 0; i < fields; i++) {
    let acc = 0n;
    for (let j = 0; j < 31; j++) {
      const k = i * 31 + j;
      acc = acc * 256n + (k < maxLen ? BigInt(padded[k]!) : 0n);
    }
    out.push(acc);
  }
  return out;
}

/** Poseidon2([tag, len, Poseidon2(packed), salt]); same as hash_string in Noir. */
export function hashString(tag: bigint, bytes: Uint8Array, maxLen: number, fields: number, salt = 0n): bigint {
  const inner = poseidon2(packBytes(bytes, maxLen, fields));
  return poseidon2([tag, BigInt(bytes.length), inner, salt]);
}

/** Poseidon2([tag, Poseidon2(values)]); same as hash_fields in Noir. */
export function hashFields(tag: bigint, values: bigint[]): bigint {
  return poseidon2([tag, poseidon2(values)]);
}

const enc = new TextEncoder();
export const utf8 = (s: string): Uint8Array => enc.encode(s);

/** Hashes as they appear in registry entries and deals (max lengths match the circuits). */
export const commitments = {
  dkimDomain: (domain: string) => hashString(TAG.DKIM_DOMAIN, utf8(domain.toLowerCase()), 64, 3),
  fromDomain: (domain: string) => hashString(TAG.FROM_DOMAIN, utf8(domain.toLowerCase()), 64, 3),
  toAddress: (address: string, salt: bigint) => hashString(TAG.TO_ADDRESS, utf8(address.toLowerCase()), 64, 3, salt),
  name: (name: string, salt: bigint) => hashString(TAG.NAME, utf8(name), 64, 3, salt),
  /** Zenith: the 6 account digits its alerts show, then the holder's name as printed. Used where other banks use the address hash (D-049). */
  accountHolder: (first3: string, last3: string, name: string, salt: bigint) => hashString(TAG.ACCOUNT_HOLDER, utf8(first3 + last3 + name), 64, 3, salt),
  /** The session ID hash a debit proof outputs; the arbiter recomputes it from the ID the payer reveals. */
  sessionId: (sessionId: string) => hashString(TAG.SESSION_ID, utf8(sessionId), 32, 2, 0n),
};
