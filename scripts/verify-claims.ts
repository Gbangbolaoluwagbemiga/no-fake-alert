/**
 * Checks that every on-chain claim in the docs can be checked by a judge, and holds:
 *  - every 64-hex transaction hash cited in README/PROGRESS/docs/package READMEs is a successful
 *    testnet transaction (Horizon keeps testnet history, unlike RPC's ~7-day window);
 *  - every contract ID cited exists on testnet (its instance is readable over RPC);
 *  - no hash is cited only in shortened form (a judge can't look up `03522fd1…`);
 *  - the live web app and API answer;
 *  - nothing user-facing (source or the live site) calls the proofs zero-knowledge (D-001).
 * Lines that cite a hash of something else (wasm, sha256, a key) are skipped by keyword.
 *
 *   pnpm --filter @nofakealert/scripts verify-claims
 */
import { readFileSync, readdirSync, existsSync } from "node:fs";
import { join, relative } from "node:path";
import { Contract, rpc } from "@stellar/stellar-sdk";

const ROOT = join(import.meta.dirname, "..");
const HORIZON = "https://horizon-testnet.stellar.org";
const RPC = "https://soroban-testnet.stellar.org";
const LIVE = [
  ["web app", "https://no-fake-alert.vercel.app/"],
  ["API health", "https://api-production-01a06e64.up.railway.app/healthz"],
  ["web proof receipt", "https://no-fake-alert.vercel.app/proofs"],
] as const;
/** Lines naming one of these cite a hash that isn't a transaction. */
const NOT_A_TX = /wasm|sha-?256|checksum|key_hash|modulus|digest|build hash|commit|nullifier|to_hash|bh=|public input/i;

function docs(): string[] {
  const out = ["README.md", "PROGRESS.md", "SECURITY.md", "AGENTS.md"].filter((f) => existsSync(join(ROOT, f))).map((f) => join(ROOT, f));
  for (const f of readdirSync(join(ROOT, "docs"))) if (f.endsWith(".md")) out.push(join(ROOT, "docs", f));
  for (const dir of ["apps", "packages", "contracts"]) {
    for (const p of readdirSync(join(ROOT, dir))) {
      const readme = join(ROOT, dir, p, "README.md");
      if (existsSync(readme)) out.push(readme);
    }
  }
  return out;
}

interface Cite { file: string; line: number; text: string }
const txs = new Map<string, Cite>();
const contracts = new Map<string, Cite>();
const shortened: Cite[] = [];

for (const file of docs()) {
  readFileSync(file, "utf8").split("\n").forEach((text, i) => {
    const cite = { file: relative(ROOT, file), line: i + 1, text: text.trim().slice(0, 140) };
    const full = text.match(/\b[0-9a-f]{64}\b/g) ?? [];
    if (!NOT_A_TX.test(text)) for (const h of full) if (!txs.has(h)) txs.set(h, cite);
    for (const c of text.match(/\bC[A-Z2-7]{55}\b/g) ?? []) if (!contracts.has(c)) contracts.set(c, cite);
    // A shortened hash is fine when the same line also carries the full one (a link).
    for (const m of text.matchAll(/`([0-9a-f]{6,})…([0-9a-f]*)`/g)) {
      const [, head, tail] = m;
      if (!full.some((h) => h.startsWith(head!) && h.endsWith(tail!)) && !NOT_A_TX.test(text)) shortened.push(cite);
    }
  });
}

const failures: string[] = [];
const where = (c: Cite) => `${c.file}:${c.line}`;

/** Retries network errors, 429 and 5xx (Horizon is a shared public service); a 404 is an answer. */
async function fetchRetrying(url: string, tries = 4): Promise<Response> {
  for (let i = 1; ; i++) {
    try {
      const r = await fetch(url, { signal: AbortSignal.timeout(20_000) });
      if (r.status !== 429 && r.status < 500) return r;
      if (i >= tries) return r;
    } catch (e) {
      if (i >= tries) throw e;
    }
    await new Promise((ok) => setTimeout(ok, 1_000 * 2 ** i));
  }
}

async function checkTx(hash: string, cite: Cite) {
  const r = await fetchRetrying(`${HORIZON}/transactions/${hash}`);
  if (r.status === 404) return failures.push(`tx ${hash.slice(0, 12)}… not found on testnet (${where(cite)}): ${cite.text}`);
  if (!r.ok) return failures.push(`tx ${hash.slice(0, 12)}…: Horizon ${r.status} (${where(cite)})`);
  const t = (await r.json()) as { successful: boolean };
  if (!t.successful) failures.push(`tx ${hash.slice(0, 12)}… FAILED on-chain (${where(cite)})`);
}

const server = new rpc.Server(RPC);
async function checkContract(id: string, cite: Cite) {
  const r = await server.getLedgerEntries(new Contract(id).getFootprint());
  if (r.entries.length === 0) failures.push(`contract ${id} not found on testnet (${where(cite)})`);
}

async function pool<T>(items: T[], n: number, fn: (t: T) => Promise<unknown>) {
  const queue = [...items];
  await Promise.all(Array.from({ length: n }, async () => { while (queue.length) await fn(queue.shift()!); }));
}

await pool([...txs], 6, ([h, c]) => checkTx(h, c));
await pool([...contracts], 4, ([id, c]) => checkContract(id, c));
for (const [name, url] of LIVE) {
  const r = await fetch(url).catch((e: Error) => e);
  if (r instanceof Error || !r.ok) failures.push(`${name} ${url}: ${r instanceof Error ? r.message : r.status}`);
}
for (const c of shortened) failures.push(`shortened hash a judge can't look up (${where(c)}): ${c.text}`);

// D-028: proofs are zero-knowledge since release v3. User-facing text may say so, but must not
// repeat the retired D-001 wording that they aren't, and the README must carry the audit caveat.
const STALE = /non-hiding|aren't formally hiding|not formally (witness-)?hiding|don(&apos;|&#x27;|')t call (this|them) zero-knowledge|describe them as zero-knowledge/gi;
const HISTORY = /\b(history|historical|retired|v1|before|earlier|superseded|original note)\b/i;
function zkClaims(name: string, text: string) {
  for (const m of text.matchAll(STALE)) {
    const at = m.index ?? 0;
    const start = Math.max(text.lastIndexOf(".", at), text.lastIndexOf("\n", at)) + 1;
    const ends = [text.indexOf(".", at), text.indexOf("\n", at)].filter((i) => i >= 0);
    const sentence = text.slice(start, ends.length ? Math.min(...ends) : text.length);
    if (!HISTORY.test(sentence)) failures.push(`says the proofs aren't zero-knowledge, which D-028 retired (${name}): ${sentence.trim().slice(0, 140)}`);
  }
}
{
  const readme = readFileSync(join(ROOT, "README.md"), "utf8");
  if (!/zero-knowledge/i.test(readme) || !/unaudited/i.test(readme)) failures.push("README must say the proofs are zero-knowledge and that the ZK verifier code is unaudited (D-028)");
}
const userFacing = ["README.md", "apps/web/public/skill.md", "apps/web/public/llms.txt", "packages/checkout/package.json"];
const walk = (dir: string): string[] => readdirSync(join(ROOT, dir), { withFileTypes: true }).flatMap((e) =>
  e.isDirectory() ? walk(join(dir, e.name)) : /\.(tsx?|md)$/.test(e.name) ? [join(dir, e.name)] : []);
for (const f of [...userFacing, ...walk("apps/web/src"), ...walk("packages/checkout/src")]) zkClaims(f, readFileSync(join(ROOT, f), "utf8"));
for (const path of ["/", "/market", "/proofs", "/testbank", "/developers", "/skill.md", "/llms.txt"]) {
  const r = await fetch(`https://no-fake-alert.vercel.app${path}`).catch(() => null);
  if (r?.ok) zkClaims(`live ${path}`, (await r.text()).replace(/<[^>]+>/g, " "));
}

console.log(`checked ${txs.size} transactions, ${contracts.size} contracts, ${LIVE.length} live URLs, in ${docs().length} documents`);
if (failures.length) {
  console.log(`\n${failures.length} problem(s):`);
  for (const f of failures) console.log(" - " + f);
  process.exit(1);
}
console.log("every cited transaction succeeded on testnet, every contract exists, every live URL answers");
