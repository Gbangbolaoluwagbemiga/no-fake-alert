/**
 * A signer's public DKIM key, from public DNS over HTTPS. Browsers can't query DNS directly, so
 * the resolver learns which signing domain was looked up, and nothing else about the email.
 */
export async function dkimKeyFromDns(record: string): Promise<string | null> {
  const r = await fetch(`https://cloudflare-dns.com/dns-query?name=${encodeURIComponent(record)}&type=TXT`, { headers: { accept: "application/dns-json" }, signal: AbortSignal.timeout(10_000) });
  if (!r.ok) return null;
  const { Answer = [] } = (await r.json()) as { Answer?: Array<{ type: number; data: string }> };
  const txt = Answer.filter((a) => a.type === 16).map((a) => a.data.replace(/"\s*"/g, "").replace(/^"|"$/g, ""));
  return txt.find((t) => /(?:^|;)\s*p=[^;\s]/.test(t)) ?? null;
}
