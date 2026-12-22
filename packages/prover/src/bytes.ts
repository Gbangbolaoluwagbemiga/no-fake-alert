/** Portable byte helpers (browser, worker and Node) so the prover has no Buffer dependency. */
export function base64ToBytes(b64: string): Uint8Array {
  const s = b64.replace(/\s+/g, "").replace(/-/g, "+").replace(/_/g, "/");
  const bin = atob(s + "===".slice((s.length + 3) % 4));
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

export function bytesToBase64(b: Uint8Array): string {
  let bin = "";
  for (const x of b) bin += String.fromCharCode(x);
  return btoa(bin);
}

export const bytesToHex = (b: Uint8Array) => Array.from(b, (x) => x.toString(16).padStart(2, "0")).join("");

export function hexToBytes(h: string): Uint8Array {
  const s = h.replace(/^0x/, "");
  const out = new Uint8Array(s.length / 2);
  for (let i = 0; i < out.length; i++) out[i] = parseInt(s.slice(i * 2, i * 2 + 2), 16);
  return out;
}

/**
 * Minimal DER reader for an RSA SubjectPublicKeyInfo: SEQUENCE { SEQUENCE { oid, null },
 * BIT STRING { SEQUENCE { INTEGER n, INTEGER e } } }. Returns n and e.
 */
export function rsaFromSpki(der: Uint8Array): { n: bigint; e: bigint } {
  let pos = 0;
  const read = (expect: number) => {
    if (der[pos] !== expect) throw new Error("not an RSA public key");
    pos++;
    let len = der[pos++]!;
    if (len & 0x80) {
      const nb = len & 0x7f;
      len = 0;
      for (let i = 0; i < nb; i++) len = (len << 8) | der[pos++]!;
    }
    return len;
  };
  read(0x30);
  const algLen = read(0x30);
  pos += algLen;
  read(0x03);
  pos++; // unused-bits byte
  read(0x30);
  const nLen = read(0x02);
  const n = BigInt("0x" + bytesToHex(der.subarray(pos, pos + nLen)));
  pos += nLen;
  const eLen = read(0x02);
  const e = BigInt("0x" + bytesToHex(der.subarray(pos, pos + eLen)));
  return { n, e };
}
