"use client";

import Link from "next/link";
import { motion } from "motion/react";
import { useQuery } from "@tanstack/react-query";
import { FileText, ArrowUpRight, BadgeCheck, Ban, Bot, Clock, Code2, FileCheck2, KeyRound, Landmark, ShieldCheck, Sparkles, Timer } from "lucide-react";
import { assetSymbol, bytesToHex, contractUrl, decodeReference, formatAsset, formatDuration, formatNaira, shortAddress } from "@nofakealert/sdk";
import { Skeleton } from "@/components/ui/skeleton";
import { LoadError, neverLoaded } from "@/components/app/load-error";
import { CopyButton } from "@/components/app/copy";
import { AnimatedNumber } from "@/components/app/animated-number";
import { chain, useRecentDeals, useTotals } from "@/lib/chain";
import { api } from "@/lib/api";
import { RealBankProof } from "@/components/landing/real-bank-proof";
import { BANKS_TO_TEST, BETA_BANK_NAMES } from "@/lib/banks";
import { API_URL, NET, REPO_URL } from "@/lib/config";
import { cn } from "@/lib/utils";

function PageHead({ eyebrow, title, children }: { eyebrow: string; title: React.ReactNode; children?: React.ReactNode }) {
  return (
    <div className="max-w-3xl">
      <p className="mb-2 text-xs font-semibold uppercase tracking-[0.2em] text-verified">{eyebrow}</p>
      <h1 className="font-display text-4xl font-semibold sm:text-5xl">{title}</h1>
      {children && <p className="mt-3 text-muted-foreground">{children}</p>}
    </div>
  );
}

function Shell({ children }: { children: React.ReactNode }) {
  return (
    <div className="relative">
      <div className="bg-aurora absolute inset-x-0 top-0 -z-10 h-80" />
      <div className="mx-auto max-w-7xl px-4 py-10 sm:px-6 sm:py-14">{children}</div>
    </div>
  );
}

/* ---------------- Proofs explorer ---------------- */

export function ProofsView() {
  const deals = useRecentDeals(100);
  const released = (deals.data ?? []).filter((d) => d.state === 3 && d.nullifiers.length > 0);
  return (
    <Shell>
      <PageHead eyebrow="Proof explorer" title="Every release, with its proof.">
        Deals released because a bank alert was proven on Stellar. Open any receipt to see what was proven and what was never sent or published.
      </PageHead>
      <div className="mt-10 overflow-hidden rounded-3xl border bg-card/70">
        <div className="grid grid-cols-[80px_1fr_1fr_1fr_120px] gap-4 border-b px-5 py-3 text-xs uppercase tracking-wider text-muted-foreground max-md:hidden">
          <span>Deal</span><span>Paid (naira)</span><span>Released</span><span>Reference</span><span className="text-right">Opened → released</span>
        </div>
        {deals.isLoading && !neverLoaded(deals) && <div className="space-y-2 p-5">{Array.from({ length: 4 }, (_, i) => <Skeleton key={i} className="h-12" />)}</div>}
        {neverLoaded(deals) && <LoadError what="the releases" onRetry={() => void deals.refetch()} className="m-5" />}
        {deals.data && released.length === 0 && <p className="p-10 text-center text-muted-foreground">No proof releases yet.</p>}
        {released.map((d, i) => (
          <motion.div key={d.id.toString()} initial={{ y: 6 }} animate={{ y: 0 }} transition={{ delay: Math.min(i, 10) * 0.03 }}>
            <Link href={`/proof/${d.id}`} className="grid grid-cols-2 items-center gap-x-4 gap-y-1.5 border-b px-5 py-4 text-sm transition-colors last:border-0 hover:bg-secondary/50 md:grid-cols-[80px_1fr_1fr_1fr_120px]">
              <span className="flex items-center gap-2 font-mono"><BadgeCheck className="size-4 text-verified" /> #{d.id.toString()}</span>
              <span className="font-medium text-naira tabular">{formatNaira(d.naira_kobo)}</span>
              <span className="tabular">{formatAsset(d.amount)} {assetSymbol(NET, d.asset)}</span>
              <span className="font-mono text-muted-foreground">{decodeReference(d.reference) ?? "–"}</span>
              <span className="text-muted-foreground tabular max-md:col-span-2 max-md:text-xs md:text-right">{d.settled_at > 0n && <span className="md:hidden">Opened to released: </span>}{d.settled_at > 0n ? formatDuration(Number(d.settled_at - d.created_at)) : "–"}</span>
            </Link>
          </motion.div>
        ))}
      </div>
    </Shell>
  );
}

/* ---------------- Banks / registry ---------------- */

const MATRIX: Array<{ bank: string; status: "supported" | "beta" | "pending"; note: string }> = [
  { bank: "TestBank (fictional)", status: "supported", note: "RSA-2048 · header-only · ToAddress binding · in the on-chain registry" },
  { bank: "GTBank", status: "supported", note: "Credit alerts · RSA-1024 (weaker than 2048) · body proof · ToAddress binding · in the on-chain registry (testnet)" },
  { bank: "Opay", status: "supported", note: "Debit alerts (\"I've paid\") · RSA-2048 · body proof · BodyAccount binding · in the on-chain registry (testnet). Two real transfers (₦208, ₦1,025) were claimed on testnet on 2026-12-26" },
  { bank: "Zenith Bank", status: "beta", note: "Beta, credit alerts · RSA-2048 · body proof · bound to the account holder's name and visible digits (Zenith doesn't sign To:) · in the on-chain registry (testnet). Checked against one real alert on 2026-12-27" },
  ...BETA_BANK_NAMES.map((bank) => ({
    bank,
    status: "beta" as const,
    note: "Beta, credit alerts: you can make a proof and check it on Stellar. Built from published samples; its key isn't registered, so it can't pay anything until a real alert confirms it",
  })),
  ...BANKS_TO_TEST.map((bank) => ({
    bank,
    status: "pending" as const,
    note: "Open for testing: not supported yet. Load a real alert on the Verify page to check whether it can be added",
  })),
];

export function BanksView() {
  const banks = useQuery({ queryKey: ["banks-keys"], queryFn: async () => Promise.all((await chain.banks()).map(async (b) => ({ bank: b, keys: await chain.keys(b) }))) });
  return (
    <Shell>
      <PageHead eyebrow="Bank key registry" title="Whose signatures count, on-chain.">
        nfa_registry pins each bank&apos;s DKIM key and both domains. Additions are timelocked (300 s on testnet; 48 h is planned for mainnet) and emit events; revocation is immediate.
      </PageHead>

      <div className="mt-10 grid gap-5 lg:grid-cols-[1.2fr_1fr]">
        <div className="min-w-0 space-y-4">
          <p className="flex items-center gap-2 font-semibold"><KeyRound className="size-4 text-verified" /> Live keys</p>
          {banks.isLoading && !neverLoaded(banks) && <Skeleton className="h-48 rounded-3xl" />}
          {neverLoaded(banks) && <LoadError what="the bank keys" onRetry={() => void banks.refetch()} />}
          {banks.data?.map(({ bank, keys }) =>
            keys.map((k, i) => (
              <motion.div key={`${bank}-${i}`} initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} className="rounded-3xl border bg-card/70 p-6">
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-3">
                    <div className="flex size-10 items-center justify-center rounded-xl bg-naira/15 font-display font-bold text-naira">{bank.slice(0, 2)}</div>
                    <div><p className="font-semibold">{bank}</p><p className="text-xs text-muted-foreground">selector s={k.selector} · RSA-{k.key_bits}</p></div>
                  </div>
                  <span className={cn("rounded-full border px-2.5 py-1 text-xs", k.revoked ? "border-forged/40 text-forged" : "border-verified/40 text-verified")}>{k.revoked ? "revoked" : "active"}</span>
                </div>
                <dl className="mt-5 grid grid-cols-1 gap-2 font-mono text-xs">
                  {[
                    ["key_hash", bytesToHex(k.key_hash)],
                    ["dkim_domain_hash", bytesToHex(k.dkim_domain_hash)],
                    ["from_domain_hash", bytesToHex(k.from_domain_hash)],
                  ].map(([a, b]) => (
                    <div key={a} className="flex items-center gap-3"><dt className="w-32 shrink-0 text-muted-foreground sm:w-36">{a}</dt><dd className="flex min-w-0 flex-1 items-center gap-3"><span className="min-w-0 flex-1 truncate">{shortAddress(b!, 12)}</span><CopyButton value={b!} label={a} className="size-7" /></dd></div>
                  ))}
                  <div className="flex gap-3"><dt className="w-36 text-muted-foreground">binding</dt><dd>{bank === "ZENITH" ? "Holder's name and visible digits (Zenith doesn't sign To:)" : k.binding === 0 ? "ToAddress (signed To: header)" : "BodyAccount"}</dd></div>
                  <div className="flex gap-3"><dt className="w-36 text-muted-foreground">valid</dt><dd>{k.valid_from === 0n ? "from registration" : new Date(Number(k.valid_from) * 1000).toLocaleDateString()} → {k.valid_until === 0n ? "open-ended" : new Date(Number(k.valid_until) * 1000).toLocaleDateString()}</dd></div>
                </dl>
              </motion.div>
            )),
          )}
          <a href={contractUrl(NET, NET.contracts.registry)} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground">
            nfa_registry on stellar.expert <ArrowUpRight className="size-3.5" />
          </a>
        </div>

        <div className="min-w-0">
          <p className="mb-4 flex items-center gap-2 font-semibold"><Landmark className="size-4 text-naira" /> Bank support matrix</p>
          <div className="overflow-hidden rounded-3xl border bg-card/60">
            {MATRIX.map((m) => (
              <div key={m.bank} className="flex items-start gap-3 border-b px-5 py-3.5 last:border-0">
                {m.status === "supported" ? <BadgeCheck className="mt-0.5 size-4 shrink-0 text-verified" /> : <Clock className={cn("mt-0.5 size-4 shrink-0", m.status === "beta" ? "text-naira" : "text-muted-foreground")} />}
                <div className="text-sm"><p className="font-medium">{m.bank}</p><p className="text-xs text-muted-foreground">{m.note}</p>{m.bank === "GTBank" && <a href="#real-bank" className="text-xs text-verified underline-offset-4 hover:underline">A real transfer, proven on testnet ↓</a>}</div>
              </div>
            ))}
          </div>
          <p className="mt-3 text-xs text-muted-foreground">
            A bank is listed as supported only after a real alert&apos;s DKIM header is checked: bank-owned <code>d=</code> (never a shared email service), <code>h=</code> covering from and subject, a signed sign of who was paid (the To: address, or the account in the body), a signed date (in the header, or for Opay in the signed body), and no <code>l=</code>.
          </p>
        </div>
      </div>
      <div className="-mx-4 sm:-mx-6"><RealBankProof /></div>
    </Shell>
  );
}

/* ---------------- Stats ---------------- */

export function StatsView() {
  const { data, isLoading, failed } = useTotals();
  const deals = useRecentDeals(200);
  const open = deals.data?.filter((d) => d.state < 3).length;
  const off = useQuery({ queryKey: ["offchain"], queryFn: api.offchain, refetchInterval: 20_000, retry: 1 });
  const origin = useQuery({ queryKey: ["origin"], queryFn: api.origin, refetchInterval: 60_000, retry: 1 });
  const onchain = [
    { icon: BadgeCheck, k: "Proof-verified trades", v: data ? <AnimatedNumber value={data.verified} /> : null },
    { icon: Sparkles, k: "USDC settled", v: data ? formatAsset(data.volume) : null },
    { icon: Timer, k: "Avg. deal opened → proof release", v: data ? (data.meanReleaseSecs === null ? "–" : formatDuration(data.meanReleaseSecs)) : null },
    { icon: Landmark, k: "Merchants with ads", v: data ? <AnimatedNumber value={data.merchants} /> : null },
    { icon: Clock, k: "Open deals", v: open !== undefined ? <AnimatedNumber value={open} /> : null },
    { icon: ShieldCheck, k: "Disputes", v: data ? <AnimatedNumber value={data.disputes} /> : null },
  ];
  return (
    <Shell>
      <PageHead eyebrow="Live stats" title="Numbers we can't make up.">
        On-chain figures are read from the escrow contract on Stellar testnet, and nearly all of them are our own testing (split below). Off-chain counters come from the hosted Teller and are labelled as such.
      </PageHead>
      <p className="mt-10 mb-4 text-sm font-semibold">On-chain</p>
      {failed && <LoadError what="the on-chain numbers" className="mb-4" />}
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
        {onchain.map((x, i) => (
          <motion.div key={x.k} initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: i * 0.05 }} className="rounded-3xl border bg-card/70 p-6">
            <x.icon className="size-5 text-verified" />
            <div className="mt-4 font-display text-4xl font-semibold tabular">{x.v ?? ((x.k === "Open deals" ? deals.isLoading && !neverLoaded(deals) : isLoading && !failed) ? <Skeleton className="h-10 w-24" /> : "–")}</div>
            <p className="mt-1 text-sm text-muted-foreground">{x.k}</p>
          </motion.div>
        ))}
      </div>
      <p className="mt-10 mb-4 text-sm font-semibold">Off-chain <span className="font-normal text-muted-foreground">(hosted demo Teller)</span></p>
      <div className="grid gap-4 sm:grid-cols-3">
        <div className="ring-forged rounded-3xl border border-forged/30 bg-card/70 p-6">
          <Ban className="size-5 text-forged" />
          <p className="mt-4 font-display text-4xl font-semibold tabular">{off.data ? <AnimatedNumber value={off.data.forgedBlocked} /> : "–"}</p>
          <p className="mt-1 text-sm text-muted-foreground">Fake alerts blocked before reaching the chain</p>
        </div>
        <div className="rounded-3xl border bg-card/70 p-6">
          <FileCheck2 className="size-5 text-verified" />
          <p className="mt-4 font-display text-4xl font-semibold tabular">{off.data ? <AnimatedNumber value={off.data.proofs} /> : "–"}</p>
          <p className="mt-1 text-sm text-muted-foreground">Proofs generated by the hosted Teller</p>
        </div>
        <div className="rounded-3xl border bg-card/70 p-6">
          <Timer className="size-5 text-stellar" />
          <p className="mt-4 font-display text-4xl font-semibold tabular">{off.data?.avgProveMs ? `${(off.data.avgProveMs / 1000).toFixed(1)}s` : "–"}</p>
          <p className="mt-1 text-sm text-muted-foreground">Average proving time on the hosted Teller</p>
        </div>
      </div>
      {off.data && <p className="mt-3 text-xs text-muted-foreground">{off.data.note}</p>}

      <p className="mt-10 mb-1 text-sm font-semibold">Who made these numbers</p>
      <p className="mb-4 max-w-3xl text-sm text-muted-foreground">So far this is almost all us: our demo desk, our fictional demo platforms and our test scripts. We split it by address so nobody mistakes our own testing for traction.</p>
      <div className="overflow-x-auto rounded-3xl border bg-card/70">
        <table className="w-full text-sm">
          <thead><tr className="border-b text-left text-muted-foreground"><th className="p-4 font-medium"><span className="sr-only">What was counted</span></th><th className="p-4 font-medium">Ours (demo and tests)</th><th className="p-4 font-medium">Not ours (upper bound)</th></tr></thead>
          <tbody>
            {([["Ads", origin.data?.ads], [`Deals (last ${origin.data?.deals?.scanned ?? "…"})`, origin.data?.deals], ["Platform orders (nfa-attest)", origin.data?.platformOrders]] as const).map(([k, v]) => (
              <tr key={k} className="border-b last:border-0"><td className="p-4">{k}</td><td className="p-4 tabular">{v ? v.ours : "–"}</td><td className="p-4 tabular">{v ? v.notOurs : "–"}</td></tr>
            ))}
          </tbody>
        </table>
      </div>
      {origin.data && (
        <details className="mt-3 text-xs text-muted-foreground">
          <summary className="cursor-pointer">{origin.data.note} Our addresses ({Object.keys(origin.data.ourAddresses).length})</summary>
          <ul className="mt-2 space-y-1 font-mono">
            {Object.entries(origin.data.ourAddresses).map(([a, label]) => <li key={a}>{shortAddress(a, 6)}: {label}</li>)}
          </ul>
        </details>
      )}
    </Shell>
  );
}

/* ---------------- Developers ---------------- */

const TS = `import { orderIdFor, openOrder, orders, verifyWebhook } from "@nofakealert/sdk";

// A platform opens an order on nfa_attest; the buyer is shown the unique amount.
const orderId = await orderIdFor("order-8812");
const { order } = await openOrder({ signer }, { orderId, bankId: "TESTBANK", recipientLast4: 1234, amountKobo: 5_000_000n });

// The merchant's Teller proves the alert. Poll the chain …
await orders().isVerified(signer.publicKey, orderId);
// … or check each signed webhook delivery (POST /v1/webhooks to register).
const ok = await verifyWebhook(secret, rawBody, req.headers["nfa-signature"]);`;

const RUST = `use nfa_interface::{verify_naira_payment, AlertKind, Expected};

let facts = verify_naira_payment(&env, &verifier, &registry, &circuit, &proof, &inputs,
    &Expected { bank_id, kind: AlertKind::Credit, amount_kobo: 5_019_000,
                not_before: milestone.created_at, recipient_email_hash: Some(hash),
                recipient_last4: 3456, recipient_name_hash: None, reference })?;`;

const MCP_SETUP = `git clone ${REPO_URL}.git
cd no-fake-alert && pnpm install`;

const MCP_CONFIG = `{
  "mcpServers": {
    "no-fake-alert": {
      "command": "pnpm",
      "args": ["--silent", "--dir", "/path/to/no-fake-alert",
               "--filter", "@nofakealert/mcp", "start"]
    }
  }
}`;

/** A real testnet order a proof verified, so the example answer can be checked. */
const MCP_ASKS = [
  { q: "Has order 676511ba…18dd from platform GDUX…W4YP been paid?", tool: "order_status", a: "Payment proven: ₦18,597.00 to TESTBANK ****3456, verified on Stellar." },
  { q: "Someone sent me no-fake-alert.vercel.app/r/… as proof. Is it real?", tool: "check_receipt", a: "Re-checks the proof on Stellar: bank, amount, account digits, time, and whether the same alert went to several people." },
  { q: "Which merchants have the most proof-verified trades?", tool: "list_ads", a: "Reads the reference marketplace's ads and on-chain reputation." },
];

export function DevelopersView() {
  const items = [
    { icon: Code2, t: "Rust crate: nfa-interface", d: "One call verifies a naira payment proof against the verifier, registry and nullifier set.", href: `${REPO_URL}/tree/main/contracts/nfa-interface`, status: "available" },
    { icon: Sparkles, t: "TypeScript SDK: @nofakealert/sdk", d: "Platform orders (openOrder, orders().isVerified, verifyWebhook), typed clients for every contract, formatting and human error messages.", href: `${REPO_URL}/tree/main/packages/sdk`, status: "available" },
    { icon: Bot, t: "MCP server: nfa-mcp", d: "order_status (has this platform order's payment been proven?) and check_receipt (is this alert receipt real?), plus the reference marketplace tools. With write enabled: open_order, open_deal, submit_proof, raise_dispute. Read-only by default; emails are proven locally.", href: `${REPO_URL}/tree/main/apps/mcp`, status: "available" },
    { icon: FileText, t: "skill.md for agents", d: "One page an agent can read to use No Fake Alert: tools, SDK, crate, API, contract IDs and the rules it must keep. Also /llms.txt.", href: "/skill.md", status: "available" },
  ];
  const endpoints = [
    ["GET", "/v1/orders/:platform/:orderId", "A platform order's status and proven facts, read from nfa_attest"],
    ["GET", "/v1/platforms/:platform", "A platform's order totals"],
    ["POST", "/v1/webhooks", "Register a webhook, signed with the platform's Stellar key; deliveries are HMAC-signed"],
    ["GET", "/desk", "The demo desk's ad, TestBank account and Teller metrics"],
    ["POST", "/testbank/pay", "Simulate a TestBank transfer for a desk deal ({ dealId, tamper })"],
    ["POST", "/testbank/alert", "Sign a TestBank credit alert for any inbox (returns .eml)"],
    ["GET", "/deals/:id/jobs", "Teller progress for a deal"],
    ["POST", "/faucet", "25 testnet USDC to a G or C address (rate-limited)"],
  ];
  return (
    <Shell>
      <PageHead eyebrow="Developers" title={<>Accept naira, <span className="text-gradient">with proof.</span></>}>
        Any P2P platform can get proof that naira arrived, and any Stellar contract can accept a Nigerian bank transfer, checked against the bank&apos;s own signature. Contracts, SDK and API are open source and live on testnet.
      </PageHead>
      <div className="mt-10 grid gap-4 md:grid-cols-3">
        {items.map((x) => (
          <a key={x.t} href={x.href} target="_blank" rel="noreferrer" className="group rounded-3xl border bg-card/70 p-6 transition-colors hover:border-stellar/40">
            <div className="flex items-center justify-between"><x.icon className="size-5 text-stellar" /><span className={cn("rounded-full border px-2 py-0.5 text-[11px]", x.status === "available" ? "border-verified/40 text-verified" : "border-naira/40 text-naira")}>{x.status}</span></div>
            <p className="mt-4 font-semibold">{x.t}</p>
            <p className="mt-1 text-sm text-muted-foreground">{x.d}</p>
          </a>
        ))}
      </div>
      <div className="mt-6 grid gap-6 lg:grid-cols-2">
        <Code title="TypeScript" code={TS} />
        <Code title="Rust (Soroban)" code={RUST} />
      </div>
      <section className="mt-6 rounded-3xl border bg-card/70 p-6 sm:p-8" aria-labelledby="mcp-claude" data-testid="mcp-claude">
        <div className="flex items-center gap-2 text-stellar"><Bot className="size-5" /><h2 id="mcp-claude" className="font-display text-xl font-semibold text-foreground">Use it from Claude</h2></div>
        <p className="mt-2 max-w-3xl text-sm text-muted-foreground">
          nfa-mcp runs on your machine and talks to Stellar testnet directly. It starts read-only: an agent can check orders and receipts but can&apos;t sign anything. Write tools appear only when you set <code className="font-mono text-xs">NFA_MCP_WRITE=1</code> with a testnet key, and no tool can release funds without a valid proof.
        </p>
        <div className="mt-6 grid gap-6 lg:grid-cols-2">
          <div className="min-w-0 space-y-4">
            <Code title="1. Get the code" code={MCP_SETUP} />
            <Code title="2. claude_desktop_config.json" code={MCP_CONFIG} />
          </div>
          <div className="min-w-0">
            <p className="font-mono text-xs text-muted-foreground">3. Ask</p>
            <ul className="mt-3 space-y-3">
              {MCP_ASKS.map((x) => (
                <li key={x.tool} className="rounded-2xl border bg-background/50 p-4">
                  <p className="text-sm font-medium">&ldquo;{x.q}&rdquo;</p>
                  <p className="mt-2 text-xs text-muted-foreground"><span className="mr-2 rounded-full border border-stellar/40 px-2 py-0.5 font-mono text-[11px] text-stellar">{x.tool}</span>{x.a}</p>
                </li>
              ))}
            </ul>
            <a href={`${REPO_URL}/tree/main/apps/mcp`} target="_blank" rel="noreferrer" className="mt-4 inline-flex items-center gap-1 text-sm text-stellar hover:underline">All tools and tests <ArrowUpRight className="size-3.5" /></a>
          </div>
        </div>
      </section>
      <div className="mt-6 grid gap-6 lg:grid-cols-2">
        <div className="min-w-0 rounded-3xl border bg-card/70 p-6">
          <p className="mb-4 font-semibold">Contracts (testnet)</p>
          {(["attest", "verifier", "registry", "escrow", "arbitration", "usdc"] as const).map((k) => (
            <div key={k} className="flex items-center gap-3 border-b py-2.5 text-sm last:border-0">
              <span className="w-24 capitalize text-muted-foreground">{k}</span>
              <a className="min-w-0 flex-1 truncate font-mono text-xs hover:text-foreground" href={contractUrl(NET, NET.contracts[k])} target="_blank" rel="noreferrer">{NET.contracts[k]}</a>
              <CopyButton value={NET.contracts[k]} label={k} className="size-7" />
            </div>
          ))}
        </div>
        <div className="min-w-0 rounded-3xl border bg-card/70 p-6">
          <p className="mb-1 font-semibold">HTTP API</p>
          <p className="mb-4 break-all font-mono text-xs text-muted-foreground">{API_URL}</p>
          {endpoints.map(([m, p, d]) => (
            <div key={p} className="flex gap-3 border-b py-2.5 text-sm last:border-0">
              <span className={cn("w-12 shrink-0 font-mono text-xs", m === "GET" ? "text-verified" : "text-naira")}>{m}</span>
              <div className="min-w-0"><p className="break-all font-mono text-xs">{p}</p><p className="text-xs text-muted-foreground">{d}</p></div>
            </div>
          ))}
        </div>
      </div>
    </Shell>
  );
}

function Code({ title, code }: { title: string; code: string }) {
  return (
    <div className="min-w-0 overflow-hidden rounded-3xl border bg-[oklch(0.11_0.01_170)]">
      <div className="flex items-center justify-between border-b border-white/5 px-5 py-3">
        <span className="font-mono text-xs text-white/50">{title}</span>
        <CopyButton value={code} label={`${title} snippet`} className="size-7 border-white/10 bg-transparent" />
      </div>
      <pre tabIndex={0} role="region" aria-label="Code sample" className="overflow-x-auto p-5 font-mono text-[12px] leading-relaxed text-white/85"><code>{code}</code></pre>
    </div>
  );
}
