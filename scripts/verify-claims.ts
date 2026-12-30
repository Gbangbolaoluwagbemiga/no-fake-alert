/**
 * Checks that every on-chain claim in the docs can be checked by a judge, and holds:
 *  - every 64-hex transaction hash cited in README/PROGRESS/docs/package READMEs is a successful
 *    testnet transaction (Horizon keeps testnet history, unlike RPC's ~7-day window);
 *  - every contract ID cited exists on testnet (its instance is readable over RPC);
 *  - no hash is cited only in shortened form (a judge can't look up `03522fd1…`);
 *  - the live web app and API answer;
 *  - each real-bank proof did what the docs say: contract, function, circuit, alert type, exact
 *    naira amount, USDC moved and fee, decoded from the transaction (deployments/real-bank-evidence.json);
 *  - the governance account in deployments/testnet.json is the admin the contracts themselves report;
 *  - the website's threat list and docs/THREAT_MODEL.md have the same rows and the same limits;
 *  - nothing user-facing (source or the live site) repeats the retired "not zero-knowledge" wording
 *    (D-028), and the README says the zero-knowledge verifier code is unaudited.
 * Lines that cite a hash of something else (wasm, sha256, a key) are skipped by keyword.
 *
 *   pnpm --filter @nofakealert/scripts verify-claims
 */
import { readFileSync, readdirSync, existsSync } from "node:fs";
import { join, relative } from "node:path";
import { Account, Address, Contract, FeeBumpTransaction, Networks, rpc, scValToNative, TransactionBuilder } from "@stellar/stellar-sdk";
import { THREATS } from "../apps/web/src/lib/threats";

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
  const out = ["README.md", "PROGRESS.md", "FINAL-REVIEW.md", "SECURITY.md", "AGENTS.md"].filter((f) => existsSync(join(ROOT, f))).map((f) => join(ROOT, f));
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

interface Proof { tx: string; bank: string; alert: "credit" | "debit"; contract: string; function: string; circuit: string; usdc: string | null; fee_xlm: string }
interface Transfer { run: string; naira: number; proofs: Proof[] }
const readJson = <T>(path: string) => JSON.parse(readFileSync(join(ROOT, path), "utf8")) as T;
/** Positions of the alert type and the amount among a proof's public inputs (nfa-verifier `verify`). */
const PI_KIND = 5, PI_AMOUNT = 6;
const asInt = (b: Uint8Array) => BigInt("0x" + Buffer.from(b).toString("hex"));

/** A successful transaction only shows that something ran. This decodes what ran. */
async function checkRealProof(t: Transfer, p: Proof) {
  const bad = (what: string, want: unknown, got: unknown) => failures.push(`real-bank run ${t.run} ${p.tx.slice(0, 8)}…: ${what} is ${String(got)} on-chain, the docs say ${String(want)}`);
  const same = (what: string, want: unknown, got: unknown) => { if (want !== got) bad(what, want, got); };
  const r = await fetchRetrying(`${HORIZON}/transactions/${p.tx}`);
  if (!r.ok) return failures.push(`real-bank run ${t.run}: Horizon ${r.status} for ${p.tx}`);
  const h = (await r.json()) as { successful: boolean; envelope_xdr: string; fee_charged: string };
  same("success", true, h.successful);
  same("fee in XLM", p.fee_xlm, (Number(h.fee_charged) / 1e7).toFixed(7));
  const parsed = TransactionBuilder.fromXDR(h.envelope_xdr, Networks.TESTNET);
  const op = (parsed instanceof FeeBumpTransaction ? parsed.innerTransaction : parsed).operations[0];
  if (op?.type !== "invokeHostFunction" || op.func.type !== "hostFunctionTypeInvokeContract") return bad("operation", "a contract call", op?.type);
  const call = op.func.invokeContract;
  const args = call.args.map((a) => scValToNative(a) as unknown);
  const inputs = args.at(-1) as Uint8Array[];
  same("contract", p.contract, Address.fromScAddress(call.contractAddress).toString());
  same("function", p.function, String(call.functionName));
  same("circuit", p.circuit, args.at(-3));
  same("alert type", p.alert, asInt(inputs[PI_KIND]!) === 0n ? "credit" : "debit");
  same("amount in kobo", BigInt(t.naira) * 100n, asInt(inputs[PI_AMOUNT]!));
  const ops = (await (await fetchRetrying(`${HORIZON}/transactions/${p.tx}/operations`)).json()) as { _embedded: { records: Array<{ asset_balance_changes?: Array<{ type: string; amount: string; asset_code?: string }> | null }> } };
  const moved = (ops._embedded.records[0]?.asset_balance_changes ?? []).filter((c) => c.asset_code === "USDC" && c.type === "transfer").map((c) => c.amount);
  same("USDC moved", p.usdc ?? "none", moved.length ? moved.join("+") : "none");
}

const manifest = readJson<Record<string, string> & { deployer: string; governance: { account: string; admin_of: string[] } }>("deployments/testnet.json");
async function view(id: string, fn: string): Promise<unknown> {
  const tx = new TransactionBuilder(new Account(manifest.deployer, "0"), { fee: "100", networkPassphrase: Networks.TESTNET })
    .addOperation(new Contract(id).call(fn)).setTimeout(30).build();
  const r = await server.simulateTransaction(tx);
  return rpc.Api.isSimulationSuccess(r) && r.result ? scValToNative(r.result.retval) : undefined;
}
async function checkGovernance(name: string) {
  const admin = (await view(manifest[name]!, "admin")) ?? ((await view(manifest[name]!, "config")) as { admin?: string } | undefined)?.admin;
  if (admin !== manifest.governance.account) failures.push(`${name}'s admin on-chain is ${String(admin)}, deployments/testnet.json says ${manifest.governance.account}`);
}

const { transfers } = readJson<{ transfers: Transfer[] }>("deployments/real-bank-evidence.json");
const proofs = transfers.flatMap((t) => t.proofs.map((p) => ({ t, p })));
for (const { t, p } of proofs) if (!txs.has(p.tx)) failures.push(`real-bank run ${t.run}: ${p.tx} isn't cited in the docs`);

{
  const rows = readFileSync(join(ROOT, "docs/THREAT_MODEL.md"), "utf8").split("\n").filter((l) => /^\| T\d+ /.test(l));
  const doc = new Map(rows.map((l) => [l.match(/T\d+/)![0], /known limit/.test(l.split("|").at(-2)!) ? "limit" : "tested"]));
  const site = new Map(THREATS.map((t) => [t.id, t.status]));
  for (const id of new Set([...doc.keys(), ...site.keys()])) if (doc.get(id) !== site.get(id)) failures.push(`threat ${id}: docs/THREAT_MODEL.md says ${doc.get(id) ?? "nothing"}, the website says ${site.get(id) ?? "nothing"}`);
}

await pool([...txs], 6, ([h, c]) => checkTx(h, c));
await pool(proofs, 3, ({ t, p }) => checkRealProof(t, p));
await pool(manifest.governance.admin_of, 2, checkGovernance);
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
console.log(`${transfers.length} real transfers: all ${proofs.length} proof transactions match their contract, function, circuit, alert type, naira amount, USDC and fee`);
console.log(`governance is the on-chain admin of ${manifest.governance.admin_of.join(", ")}; ${THREATS.length} threats match between the docs and the website`);
console.log("every cited transaction succeeded on testnet, every contract exists, every live URL answers");
