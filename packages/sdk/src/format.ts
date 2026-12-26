/** USDC and EURC on Stellar use 7 decimals. */
export const UNIT = 10_000_000n;

/** 312500000n -> "31.25" (trailing zeros trimmed, at least 2 decimals). */
export function formatAsset(amount: bigint, decimals = 7): string {
  const neg = amount < 0n;
  const a = neg ? -amount : amount;
  const base = 10n ** BigInt(decimals);
  const whole = a / base;
  let frac = (a % base).toString().padStart(decimals, "0").replace(/0+$/, "");
  if (frac.length < 2) frac = frac.padEnd(2, "0");
  return `${neg ? "-" : ""}${whole.toLocaleString("en-US")}.${frac}`;
}

/** "31.25" -> 312500000n. Strict: digits, optional dot, at most `decimals` places. */
export function parseAsset(s: string, decimals = 7): bigint {
  const t = s.trim().replace(/,/g, "");
  if (!/^\d+(\.\d+)?$/.test(t)) throw new Error("enter a number like 25 or 31.50");
  const [w, f = ""] = t.split(".") as [string, string?];
  if (f.length > decimals) throw new Error(`at most ${decimals} decimal places`);
  return BigInt(w) * 10n ** BigInt(decimals) + BigInt(f.padEnd(decimals, "0"));
}

/** 5019000n kobo -> "₦50,190.00". */
export function formatNaira(kobo: bigint | number): string {
  const k = BigInt(kobo);
  return `₦${(k / 100n).toLocaleString("en-US")}.${(k % 100n).toString().padStart(2, "0")}`;
}

/** Rate is kobo per whole asset unit: 160000n -> "₦1,600.00". */
export const formatRate = (rateKobo: bigint) => formatNaira(rateKobo);

/** Naira (kobo) a buyer pays for `amount` of the asset at `rateKobo`, before the unique offset. */
export function nairaFor(amount: bigint, rateKobo: bigint, decimals = 7): bigint {
  return (amount * rateKobo) / 10n ** BigInt(decimals);
}

/** The largest unique offset (kobo) the escrow adds to a deal: 2% of its naira price, between ₦99 and ₦999. */
export function maxUniqueOffset(baseKobo: bigint): bigint {
  const naira = baseKobo / 100n / 50n;
  return (naira < 99n ? 99n : naira > 999n ? 999n : naira) * 100n;
}

/** The reference packs "NFA-XXXXXX" ASCII into the top bytes of a 31/32-byte field; all-zero means none. */
export function decodeReference(bytes: Uint8Array | string): string | null {
  const b = typeof bytes === "string" ? hexToBytes(bytes) : bytes;
  const start = b.length === 32 ? 1 : 0;
  const ascii = Array.from(b.slice(start, start + 10)).map((c) => String.fromCharCode(c)).join("");
  return /^NFA-[A-Z0-9]{6}$/.test(ascii) ? ascii : null;
}

export function hexToBytes(h: string): Uint8Array {
  const s = h.startsWith("0x") ? h.slice(2) : h;
  const out = new Uint8Array(s.length / 2);
  for (let i = 0; i < out.length; i++) out[i] = parseInt(s.slice(i * 2, i * 2 + 2), 16);
  return out;
}

export const bytesToHex = (b: Uint8Array) => Array.from(b, (x) => x.toString(16).padStart(2, "0")).join("");

/** "GABC…WXYZ" */
export const shortAddress = (a: string, n = 4) => (a.length > 2 * n + 1 ? `${a.slice(0, n)}…${a.slice(-n)}` : a);

/** 125 -> "2m 05s", 7300 -> "2h 01m". */
export function formatDuration(secs: number): string {
  const s = Math.max(0, Math.floor(secs));
  if (s < 60) return `${s}s`;
  if (s < 3600) return `${Math.floor(s / 60)}m ${(s % 60).toString().padStart(2, "0")}s`;
  return `${Math.floor(s / 3600)}h ${Math.floor((s % 3600) / 60).toString().padStart(2, "0")}m`;
}
