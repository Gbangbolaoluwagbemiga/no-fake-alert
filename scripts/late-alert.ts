/**
 * Live check of T54 / D-046 on testnet: a naira payment whose alert arrives after the pay window
 * still releases the USDC, and nobody can refund the deal from under it.
 *
 *   pnpm --filter @nofakealert/scripts late-alert open <ad id>       # prints the deal id and its pay-by time
 *   pnpm --filter @nofakealert/scripts late-alert settle <deal id>   # after pay-by, inside the grace
 *
 * `settle` simulates `refund_expired` (it must be refused with TooEarly), then pays through
 * TestBank and waits for the desk's Teller to prove the late alert and release.
 */
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const API = process.env.NFA_API_URL ?? "https://api-production-01a06e64.up.railway.app";
const dep = JSON.parse(readFileSync(join(import.meta.dirname, "../deployments/testnet.json"), "utf8")) as { escrow: string };
const BUYER = "nfa-e2e-buyer"; // a testnet test account, by alias only
const [step, id] = process.argv.slice(2);
if ((step !== "open" && step !== "settle") || !/^\d+$/.test(id ?? "")) throw new Error("usage: late-alert open <ad id> | settle <deal id>");

function call(fn: string, args: string[], send: boolean) {
  const r = spawnSync("stellar", ["contract", "invoke", "--network", "testnet", "--source", BUYER, "--id", dep.escrow, ...(send ? [] : ["--send=no"]), "--", fn, ...args], { encoding: "utf8" });
  return { ok: r.status === 0, out: r.stdout.trim(), err: r.stderr, tx: /tx\/([0-9a-f]{64})/.exec(r.stderr)?.[1] };
}
const must = (r: ReturnType<typeof call>) => { if (!r.ok) throw new Error(r.err.slice(-800)); return r; };
interface Deal { state: number; pay_by: string | number; terms: { refund_after: string | number } }
const deal = (d: string) => JSON.parse(must(call("get_deal", ["--deal_id", d], false)).out) as Deal;
const at = (s: string | number) => new Date(Number(s) * 1000).toISOString();
async function post(path: string, body: unknown) {
  const r = await fetch(API + path, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
  const j = (await r.json()) as Record<string, unknown>;
  if (!r.ok) throw new Error(`${path}: ${String(j.error ?? r.status)}`);
  return j;
}

if (step === "open") {
  const buyer = spawnSync("stellar", ["keys", "address", BUYER], { encoding: "utf8" }).stdout.trim();
  const t = must(call("take_ad", ["--ad_id", id!, "--taker", buyer, "--amount", "10000000"], true));
  const dealId = t.out.replace(/"/g, "");
  const d = deal(dealId);
  console.log(JSON.stringify({ deal: dealId, take_ad: t.tx, pay_by: at(d.pay_by), refund_after: at(d.terms.refund_after) }, null, 2));
} else {
  const d = deal(id!);
  const now = Date.now() / 1000;
  if (now <= Number(d.pay_by) || now >= Number(d.terms.refund_after)) throw new Error(`run this between ${at(d.pay_by)} and ${at(d.terms.refund_after)}`);
  const refund = call("refund_expired", ["--deal_id", id!], false);
  const code = /Error\(Contract, #(\d+)\)/.exec(refund.err)?.[1];
  if (refund.ok || !code) throw new Error(`refund_expired should be refused by the contract in the grace: ${refund.err.slice(-300)}`);
  console.log(`refund_expired refused in the grace: contract error #${code}`);
  const acct = await post("/testbank/accounts", { name: "LATE PAYER" });
  const token = acct.token as string;
  await post("/testbank/accounts/faucet", { token });
  const paid = await post("/testbank/pay", { dealId: id, token });
  console.log(`paid ${String(paid.amount)} ${Math.round(now - Number(d.pay_by))} s after pay-by`);
  for (let i = 0; i < 40; i++) {
    await new Promise((r) => setTimeout(r, 3000));
    const { jobs } = (await (await fetch(`${API}/deals/${id}/jobs`)).json()) as { jobs: Array<{ outcome: string; tx: string | null }> };
    const done = jobs.find((j) => j.outcome === "released");
    if (done) { console.log(`released: ${done.tx}; on-chain state ${deal(id!).state} (3 = Released)`); process.exit(0); }
  }
  throw new Error("not released within 2 minutes");
}
