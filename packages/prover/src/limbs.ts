/** Splits a non-negative integer into little-endian limbs of `bits` bits (the layout noir-bignum uses). */
export function toLimbs(value: bigint, count: number, bits = 120): bigint[] {
  if (value < 0n) throw new Error("negative value");
  const mask = (1n << BigInt(bits)) - 1n;
  const out: bigint[] = [];
  let v = value;
  for (let i = 0; i < count; i++) {
    out.push(v & mask);
    v >>= BigInt(bits);
  }
  if (v !== 0n) throw new Error("value does not fit in the limbs");
  return out;
}

export function bitLength(n: bigint): number {
  return n.toString(2).length;
}

/** Barrett reduction parameter noir-bignum v0.11 expects: floor(2^(2*bits + 6) / n) (BARRETT_REDUCTION_OVERFLOW_BITS = 6). */
export function barrettRedc(modulus: bigint): bigint {
  return (1n << BigInt(2 * bitLength(modulus) + 6)) / modulus;
}

export function bytesToBigint(bytes: Uint8Array): bigint {
  let v = 0n;
  for (const b of bytes) v = (v << 8n) | BigInt(b);
  return v;
}

export function hex(v: bigint): string {
  return "0x" + v.toString(16);
}
