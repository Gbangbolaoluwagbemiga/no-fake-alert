/**
 * SHA-256 state after whole 64-byte blocks, for body proofs: the circuit finishes the hash
 * from this state over the body's tail (circuits/lib/src/body.nr). Platform crypto APIs
 * don't expose the intermediate state, so the compression function is written out here and
 * checked against node:crypto in the tests.
 */

const K = new Uint32Array([
  0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
  0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
  0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
  0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
  0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
  0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
  0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
  0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
]);

export const SHA256_IV = [0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a, 0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19];

const rotr = (x: number, n: number) => (x >>> n) | (x << (32 - n));

function compress(state: Uint32Array, block: Uint8Array, at: number): void {
  const w = new Uint32Array(64);
  for (let i = 0; i < 16; i++) {
    const o = at + i * 4;
    w[i] = (block[o]! << 24) | (block[o + 1]! << 16) | (block[o + 2]! << 8) | block[o + 3]!;
  }
  for (let i = 16; i < 64; i++) {
    const s0 = rotr(w[i - 15]!, 7) ^ rotr(w[i - 15]!, 18) ^ (w[i - 15]! >>> 3);
    const s1 = rotr(w[i - 2]!, 17) ^ rotr(w[i - 2]!, 19) ^ (w[i - 2]! >>> 10);
    w[i] = (w[i - 16]! + s0 + w[i - 7]! + s1) >>> 0;
  }
  let [a, b, c, d, e, f, g, h] = state as unknown as number[];
  for (let i = 0; i < 64; i++) {
    const t1 = (h! + (rotr(e!, 6) ^ rotr(e!, 11) ^ rotr(e!, 25)) + ((e! & f!) ^ (~e! & g!)) + K[i]! + w[i]!) >>> 0;
    const t2 = ((rotr(a!, 2) ^ rotr(a!, 13) ^ rotr(a!, 22)) + ((a! & b!) ^ (a! & c!) ^ (b! & c!))) >>> 0;
    h = g; g = f; f = e; e = (d! + t1) >>> 0; d = c; c = b; b = a; a = (t1 + t2) >>> 0;
  }
  state[0] = (state[0]! + a!) >>> 0; state[1] = (state[1]! + b!) >>> 0;
  state[2] = (state[2]! + c!) >>> 0; state[3] = (state[3]! + d!) >>> 0;
  state[4] = (state[4]! + e!) >>> 0; state[5] = (state[5]! + f!) >>> 0;
  state[6] = (state[6]! + g!) >>> 0; state[7] = (state[7]! + h!) >>> 0;
}

/** State after compressing `prefix`, which must be whole 64-byte blocks (empty gives the IV). */
export function sha256Midstate(prefix: Uint8Array): number[] {
  if (prefix.length % 64 !== 0) throw new Error("prefix must be whole 64-byte blocks");
  const state = new Uint32Array(SHA256_IV);
  for (let at = 0; at < prefix.length; at += 64) compress(state, prefix, at);
  return [...state];
}

/** Full SHA-256 from a midstate (for tests and self-checks before proving). */
export function sha256FromState(state: number[], tail: Uint8Array, totalLen: number): Uint8Array {
  const s = new Uint32Array(state);
  const padded = new Uint8Array(Math.ceil((tail.length + 9) / 64) * 64);
  padded.set(tail);
  padded[tail.length] = 0x80;
  const bits = BigInt(totalLen) * 8n;
  for (let j = 0; j < 8; j++) padded[padded.length - 1 - j] = Number((bits >> BigInt(8 * j)) & 0xffn);
  for (let at = 0; at < padded.length; at += 64) compress(s, padded, at);
  const out = new Uint8Array(32);
  s.forEach((v, i) => { out[4 * i] = v >>> 24; out[4 * i + 1] = (v >>> 16) & 0xff; out[4 * i + 2] = (v >>> 8) & 0xff; out[4 * i + 3] = v & 0xff; });
  return out;
}
