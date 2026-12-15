/** Public outputs, in circuit order (circuits/lib/src/lib.nr OUT_*). The escrow decodes the same layout. */
export const OUTPUT_NAMES = [
  "keyHash",
  "dkimDomainHash",
  "fromDomainHash",
  "toHash",
  "nullifier",
  "kind",
  "amountKobo",
  "reference",
  "accountLast4",
  "timestamp",
  "recipientLast4",
  "recipientNameHash",
  "sessionIdHash",
  "senderNameHash",
] as const;

export type PublicOutputs = Record<(typeof OUTPUT_NAMES)[number], bigint>;

/** Decodes bb's public_inputs file: 32-byte big-endian field elements, concatenated. */
export function decodePublicOutputs(bytes: Uint8Array): PublicOutputs {
  if (bytes.length !== OUTPUT_NAMES.length * 32) throw new Error(`expected ${OUTPUT_NAMES.length} public inputs, got ${bytes.length / 32}`);
  const out = {} as PublicOutputs;
  OUTPUT_NAMES.forEach((name, i) => {
    out[name] = BigInt("0x" + Buffer.from(bytes.subarray(i * 32, (i + 1) * 32)).toString("hex"));
  });
  return out;
}

/** The reference packs up to 10 ASCII bytes into the top of a 31-byte field ("NFA-7F3K2Q"); 0 means none. */
export function decodeReference(v: bigint): string | null {
  if (v === 0n) return null;
  const hexStr = v.toString(16).padStart(62, "0");
  return Buffer.from(hexStr.slice(0, 20), "hex").toString("ascii");
}

export function encodeReference(ref: string): bigint {
  if (!/^NFA-[A-Z0-9]{6}$/.test(ref)) throw new Error("bad reference");
  const buf = Buffer.alloc(31);
  Buffer.from(ref, "ascii").copy(buf);
  return BigInt("0x" + buf.toString("hex"));
}
