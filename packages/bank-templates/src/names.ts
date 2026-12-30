/**
 * Name matching for the KYC check on stolen-account payments (T19, CLAUDE.md 1.1a).
 *
 * Banks print names in different orders and lengths ("ADEBAYO TUNDE M.", "TUNDE ADEBAYO"),
 * so names are normalised (uppercase, letters only, tokens sorted) and compared as token
 * sets. A mismatch never rejects a payment: Teller holds the trade for the merchant.
 */
export function nameTokens(name: string): string[] {
  return name
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .toUpperCase()
    .replace(/[^A-Z ]+/g, " ")
    .split(/\s+/)
    .filter((t) => t.length > 1)
    .sort();
}

/** Uppercase, accents and punctuation stripped, initials dropped, tokens sorted. */
export function normalizeName(name: string): string {
  return nameTokens(name).join(" ");
}

export type NameMatch = "match" | "partial" | "mismatch";

/**
 * Compares the payer name on a bank alert with a verified (KYC) name.
 * - `match`: same tokens.
 * - `partial`: every token on the alert is in the verified name, and at least two are
 *   (banks often drop a middle name). Treated as a match.
 * - `mismatch`: anything else, e.g. a different person's account paid.
 */
export function compareNames(onAlert: string, verified: string): NameMatch {
  // Sets on both sides: a repeated token must not stand in for a missing one.
  const a = [...new Set(nameTokens(onAlert))];
  const v = new Set(nameTokens(verified));
  if (a.length === 0 || v.size === 0) return "mismatch";
  const inV = a.filter((t) => v.has(t)).length;
  if (inV === a.length && a.length === v.size) return "match";
  if (inV === a.length && a.length >= 2) return "partial";
  return "mismatch";
}
