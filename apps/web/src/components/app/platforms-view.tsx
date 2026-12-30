"use client";

import { useEffect, useState } from "react";
import { AnimatePresence, motion } from "motion/react";
import { useQuery } from "@tanstack/react-query";
import { ArrowRight, BadgeCheck, Ban, Building2, Cloud, Copy as CopyIcon, Cpu, Loader2, MailCheck, Network, Repeat2, Server, ShieldCheck, ShieldX, Webhook } from "lucide-react";
import { toast } from "sonner";
import { contractUrl, formatNaira, shortAddress, txUrl } from "@nofakealert/sdk";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import { BankEmail } from "@/components/app/bank-email";
import { OwnBankOrder } from "@/components/app/own-bank-order";
import { TestbankAccount } from "@/components/app/testbank-account";
import { useTestbankAccount, type TestbankAccountHandle } from "@/hooks/use-testbank-account";
import { api, type AttestOrder, type DemoMerchant, type DemoOrderState, type DemoPlatforms } from "@/lib/api";
import { NET } from "@/lib/config";
import { cn } from "@/lib/utils";

type P = "a" | "b";

const SNIPPET = `import { openOrder, orders, verifyWebhook, orderIdFor } from "@nofakealert/sdk";

// 1. Your buyer starts an order. Name the merchant's bank inbox (salted hash) and account digits.
const { order } = await openOrder({ signer: platformKey }, {
  orderId: await orderIdFor(myOrder.id),   // your id, hashed: nothing internal is published
  bankId: "TESTBANK", recipientEmailHash: merchant.emailHash, recipientLast4: merchant.last4,
  amountKobo: 5_000_000n,                  // the contract adds a unique ₦1–999
});
showBuyer(order.amount_kobo, order.referenceText);

// 2. The merchant's Teller proves the bank's signed alert. You get a signed webhook…
app.post("/nfa", async (req, res) => {
  if (!(await verifyWebhook(secret, req.rawBody, req.headers["nfa-signature"]))) return res.sendStatus(401);
  // 3. …and, trusting no one, confirm on-chain before releasing from your own escrow.
  if (await orders().isVerified(platform, req.body.orderId)) await releaseEscrow(req.body.orderId);
  res.sendStatus(200);
});`;

export function PlatformsView() {
  const info = useQuery({ queryKey: ["demo-platforms"], queryFn: api.demoPlatforms, retry: 1 });
  const [first, setFirst] = useState<{ p: P; id: string } | null>(null);
  const tb = useTestbankAccount();

  return (
    <div className="relative">
      <div className="bg-aurora absolute inset-x-0 top-0 -z-10 h-96" />
      <div className="mx-auto max-w-7xl px-4 py-10 sm:px-6 sm:py-14">
        <p className="mb-2 flex items-center gap-2 text-xs font-semibold uppercase tracking-[0.2em] text-verified"><Network className="size-4" /> For P2P platforms, OTC desks and wallets</p>
        <h1 className="max-w-4xl font-display text-4xl font-semibold leading-tight sm:text-6xl">Proof of naira payment, for every P2P platform.</h1>
        <p className="mt-4 max-w-3xl text-lg text-muted-foreground">
          Keep your users, your order book and your escrow. Ask No Fake Alert one question: <em>did this order&apos;s naira really arrive?</em> The answer is a zero-knowledge proof of the bank&apos;s own DKIM-signed alert, checked on Stellar. Screenshots, spoofed SMS and support tickets can&apos;t produce one.
        </p>
        <p className="mt-3 max-w-3xl text-sm text-muted-foreground">
          Designed for platforms to integrate. No platform has integrated yet: the two below are <strong>fictional</strong>, run by this demo on Stellar testnet. They use TestBank, our fictional bank, or your own bank account.
        </p>

        <div className="mt-10 grid gap-3 sm:grid-cols-4">
          {[
            { icon: Building2, t: "Platform opens an order", b: "open_order: bank, merchant (salted inbox hash, last 4), amount. The contract makes the amount unique." },
            { icon: MailCheck, t: "Buyer pays at their bank", b: "The merchant's bank emails a DKIM-signed credit alert. Nobody shares a login." },
            { icon: Cpu, t: "Merchant's Teller proves it", b: "On the merchant's machine. Only the proof leaves the inbox. Anyone may submit it." },
            { icon: Webhook, t: "Platform releases", b: "payment_verified on-chain, plus a signed webhook. Your escrow, your rules." },
          ].map((s, i) => (
            <motion.div key={s.t} initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: i * 0.06 }} className="rounded-3xl border bg-card/70 p-5">
              <s.icon className="size-5 text-verified" />
              <p className="mt-3 font-semibold">{i + 1}. {s.t}</p>
              <p className="mt-1 text-sm text-muted-foreground">{s.b}</p>
            </motion.div>
          ))}
        </div>

        <h2 className="mt-14 font-display text-3xl font-semibold">Try it: two platforms, one merchant</h2>
        <p className="mt-2 max-w-3xl text-muted-foreground">
          Both fictional platforms list the same merchants. Each merchant runs Teller in any-platform mode: one Teller proves that merchant&apos;s payments on every platform, so neither platform runs anything to check naira. Pick a merchant, open an order, send a forged alert, then pay from your TestBank account and watch the platform&apos;s webhook arrive. Then try to reuse that alert on the other platform. Have a real bank account? <a className="text-verified underline underline-offset-4" href="#own-bank">Use your own instead</a>.
        </p>
        {info.isError && <p className="mt-6 rounded-3xl border border-dashed p-8 text-muted-foreground">The platform demo isn&apos;t reachable right now: {(info.error as Error).message}</p>}
        {info.isLoading && <Skeleton className="mt-6 h-80 rounded-3xl" />}
        {info.data && (
          <>
            <p className="mt-3 text-xs text-muted-foreground">
              Contract <a className="underline" href={contractUrl(NET, info.data.attest)} target="_blank" rel="noreferrer">nfa-attest {shortAddress(info.data.attest)}</a> · merchant {info.data.merchant.name}, {info.data.merchant.bank} ••••{info.data.merchant.last4}
              {!info.data.webhooks && " · webhooks are off on this server (local run); the chain still shows every result"}
            </p>
            <div className="mt-6 rounded-3xl border bg-card/70 p-5">
              <p className="text-sm font-semibold">You are the buyer</p>
              <p className="mt-1 text-sm text-muted-foreground">A genuine payment is a transfer from your TestBank account, so it needs test naira and comes out of your balance. A forged alert moves no money: that&apos;s the scam. You never upload a receipt: a buyer can fake one, so TestBank emails the merchant itself, and you can open that email below.</p>
              <TestbankAccount tb={tb} className="mt-4" />
            </div>
            <div className="mt-6 grid gap-6 lg:grid-cols-2">
              {(["a", "b"] as const).map((p) => (
                <PlatformCard key={p} p={p} tb={tb} merchants={merchantsOf(info.data)} name={info.data.platforms[p].name} address={info.data.platforms[p].address} onVerified={(id, m) => { if (m === "desk") setFirst((f) => f ?? { p, id }); }} />
              ))}
            </div>
            {first && <ReusePanel first={first} otherName={info.data.platforms[first.p === "a" ? "b" : "a"].name} />}
            <OwnBankOrder platform={info.data.platforms.a.name} />
          </>
        )}

        <div className="mt-14 grid gap-6 lg:grid-cols-[1.2fr_1fr]">
          <div className="min-w-0 self-start rounded-3xl border bg-card/70 p-6">
            <div className="flex items-center justify-between">
              <h3 className="font-display text-xl font-semibold">The whole integration</h3>
              <Button variant="ghost" size="sm" onClick={() => { void navigator.clipboard.writeText(SNIPPET); toast.success("Copied"); }}><CopyIcon className="size-4" /> Copy</Button>
            </div>
            <pre tabIndex={0} role="region" aria-label="Code sample" className="mt-4 overflow-x-auto rounded-2xl bg-secondary p-4 text-xs leading-relaxed"><code>{SNIPPET}</code></pre>
          </div>
          <div className="min-w-0 space-y-4">
            <Why icon={Repeat2} title="One alert, one order, on every platform" body="Each proven alert's nullifier is spent in a set shared by every NFA app. A genuine ₦50,000 alert that paid an order on one platform is refused on every other one, and by the escrow and the match fund." />
            <Why icon={ShieldCheck} title="No steering between platforms" body="While one platform has an order open to a merchant for ₦50,248, no platform can open another one for the same merchant and amount. An alert can't be pointed at a look-alike order." />
            <Why icon={BadgeCheck} title="What you check, and what you still trust" body="is_verified() on-chain is the answer, readable by anyone; our webhook only tells you to look. nfa_attest holds no funds and has no admin. You still trust the bank's email signature and our registry of bank keys, which a 2-of-3 multisig changes behind a timelock. On testnet one person holds all three keys." />
            <div className="rounded-3xl border bg-card/70 p-5 text-sm">
              <p className="font-semibold">API (no key needed on testnet)</p>
              <ul className="mt-2 space-y-1 font-mono text-xs text-muted-foreground">
                <li>GET /v1/orders/:platform/:orderId</li>
                <li>GET /v1/platforms/:platform</li>
                <li>POST /v1/webhooks (signed by your platform key)</li>
                <li>POST /relayer (sponsored open_order, submit_proof)</li>
              </ul>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}

type MerchantInfo = { id: DemoMerchant; name: string; last4: number; teller: string };

function merchantsOf(d: DemoPlatforms): MerchantInfo[] {
  const m = d.merchants ?? { desk: { ...d.merchant, teller: "inside the NFA API" } };
  return (["desk", "cloud"] as const).flatMap((id) => (m[id] ? [{ id, name: m[id].name, last4: m[id].last4, teller: m[id].teller }] : []));
}

function Why({ icon: Icon, title, body }: { icon: typeof Repeat2; title: string; body: string }) {
  return (
    <div className="rounded-3xl border bg-card/70 p-5">
      <p className="flex items-center gap-2 font-semibold"><Icon className="size-4 text-verified" /> {title}</p>
      <p className="mt-1 text-sm text-muted-foreground">{body}</p>
    </div>
  );
}

function PlatformCard({ p, name, address, tb, merchants, onVerified }: { p: P; name: string; address: string; tb: TestbankAccountHandle; merchants: MerchantInfo[]; onVerified: (id: string, m: DemoMerchant) => void }) {
  const [naira, setNaira] = useState(p === "a" ? "20000" : "35000");
  const [merchant, setMerchant] = useState<DemoMerchant>(p === "b" && merchants.some((m) => m.id === "cloud") ? "cloud" : "desk");
  const [orderMerchant, setOrderMerchant] = useState<DemoMerchant>("desk");
  const [order, setOrder] = useState<AttestOrder | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const state = useQuery({
    queryKey: ["demo-order", p, order?.id],
    queryFn: () => api.demoOrder(p, order!.id),
    enabled: !!order,
    refetchInterval: (q) => {
      const d = q.state.data;
      const running = d?.teller.some((j) => !["verified", "rejected", "held", "failed", "released"].includes(j.outcome));
      return d && d.order.status !== 0 && !running && (d.released || d.webhooks.some((w) => w.type === "payment_verified") || d.order.status === 2) ? 8_000 : 1_500;
    },
  });
  const s = state.data;
  const verifiedId = s?.order.status === 1 ? order?.id : undefined;
  useEffect(() => { if (verifiedId) onVerified(verifiedId, orderMerchant); }, [verifiedId, orderMerchant, onVerified]);
  const seller = merchants.find((m) => m.id === orderMerchant);
  const need = order ? BigInt(order.amount_kobo) : undefined;
  const canPay = !!tb.account && need !== undefined && BigInt(tb.account.balanceKobo) >= need;

  // One payment per order: while Teller works on a real alert, sending again would only pay twice.
  const proving = !!s?.teller.some((j) => !j.tampered && j.outcome === "running");

  const act = async (label: string, f: () => Promise<unknown>) => {
    setBusy(label);
    try { await f(); void state.refetch(); } catch (e) { toast.error((e as Error).message); } finally { setBusy(null); }
  };

  return (
    <motion.div layout data-testid={`platform-card-${p}`} className="rounded-3xl border bg-card/70 p-6">
      <div className="flex items-start justify-between gap-3">
        <div>
          <p className="font-display text-xl font-semibold">{name}</p>
          <p className="text-xs text-muted-foreground">fictional P2P platform · key {shortAddress(address)}</p>
        </div>
        {s && <StatusBadge status={s.order.statusName} />}
      </div>

      {!order ? (
        <div className="mt-5">
          <p className="text-sm text-muted-foreground">Merchant (each runs its own Teller):</p>
          <div className="mt-2 grid gap-2 sm:grid-cols-2" role="radiogroup" aria-label={`${name} merchant`}>
            {merchants.map((m) => (
              <button key={m.id} type="button" role="radio" aria-checked={merchant === m.id} data-testid={`merchant-${p}-${m.id}`} onClick={() => setMerchant(m.id)}
                className={cn("rounded-2xl border p-3 text-left text-sm transition", merchant === m.id ? "border-verified bg-verified/10" : "hover:bg-secondary/60")}>
                <span className="flex items-center gap-2 font-medium">{m.id === "cloud" ? <Cloud className="size-4" /> : <Server className="size-4" />} {m.name}</span>
                <span className="mt-0.5 block text-xs text-muted-foreground">TestBank ••••{m.last4} · Teller {m.teller}</span>
              </button>
            ))}
          </div>
          <p className="mt-4 text-sm text-muted-foreground">A buyer wants to pay the merchant about this much:</p>
          <div className="mt-2 flex gap-2">
            <div className="relative flex-1">
              <span className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-muted-foreground">₦</span>
              <Input aria-label={`${name} order amount in naira`} inputMode="numeric" className="pl-7" value={naira} onChange={(e) => setNaira(e.target.value)} />
            </div>
            <Button disabled={!!busy} onClick={() => act("open", async () => {
              const n = Number(naira.replace(/,/g, ""));
              if (!Number.isInteger(n) || n < 1000 || n > 500_000) throw new Error("Enter a whole amount between ₦1,000 and ₦500,000.");
              const r = await api.demoOpen(p, n, merchant);
              setOrderMerchant(merchant);
              setOrder(r.order);
            })}>{busy === "open" ? <Loader2 className="animate-spin" /> : null} Open order</Button>
          </div>
        </div>
      ) : (
        <div className="mt-5 space-y-4">
          <div className="rounded-2xl bg-secondary/60 p-4">
            <p className="text-xs uppercase tracking-wider text-muted-foreground">Buyer must send exactly</p>
            <p className="font-display text-3xl font-semibold tabular">{formatNaira(BigInt(order.amount_kobo))}</p>
            <p className="mt-1 text-sm text-muted-foreground">Narration <span className="font-mono text-foreground">{order.referenceText}</span> · order <span className="font-mono">{order.id.slice(0, 10)}…</span></p>
            {seller && <p className="mt-1 text-xs text-muted-foreground">To {seller.name}, TestBank ••••{seller.last4} · its Teller runs {seller.teller}</p>}
          </div>
          {s?.order.status === 0 && (
            <>
              <div className="flex flex-wrap gap-2">
                <Button variant="outline" disabled={!!busy} onClick={() => act("forge", () => api.demoPay(p, order.id, true))}>{busy === "forge" ? <Loader2 className="animate-spin" /> : <ShieldX className="text-forged" />} Send a forged alert</Button>
                <Button disabled={!!busy || !canPay || proving} onClick={() => act("pay", async () => {
                  if (!tb.token) throw new Error("Get test naira first: a real transfer comes out of your TestBank account.");
                  const r = await api.demoPay(p, order.id, false, tb.token);
                  tb.spent(r.balanceKobo);
                })}>{busy === "pay" || proving ? <Loader2 className="animate-spin" /> : <ArrowRight />} Send {formatNaira(BigInt(order.amount_kobo))} from TestBank</Button>
              </div>
              {!canPay && <p className="text-xs text-muted-foreground">{tb.account ? "Your TestBank balance is too low for this order. Get more test naira above." : "Get test naira above to pay. The forged alert needs none."}</p>}
            </>
          )}
          {s && <Timeline s={s} name={name} merchant={seller?.name ?? "the merchant"} />}
          {s?.order.status !== 0 && <Button variant="ghost" size="sm" onClick={() => setOrder(null)}>Open another order</Button>}
        </div>
      )}
    </motion.div>
  );
}

function StatusBadge({ status }: { status: AttestOrder["statusName"] }) {
  return (
    <span className={cn("rounded-full px-3 py-1 text-xs font-semibold", status === "Verified" ? "bg-verified/15 text-verified" : status === "Cancelled" ? "bg-secondary text-muted-foreground" : "bg-naira/15 text-naira")}>
      {status === "Open" ? "Waiting for payment" : status === "Verified" ? "Payment proven" : "Cancelled"}
    </span>
  );
}

function Timeline({ s, name, merchant }: { s: DemoOrderState; name: string; merchant: string }) {
  const rows: Array<{ key?: string; ok: boolean | null; text: React.ReactNode }> = [];
  const emails = s.emails ?? [];
  const email = (m: (typeof emails)[number]) => rows.push({ key: `email-${m.jobId}`, ok: !m.tampered, text: <BankEmail eml={m.eml} tampered={m.tampered} amountKobo={BigInt(s.order.amount_kobo)} merchant={merchant} /> });
  // The cloud Teller lists its job a moment after the email is sent: show the email straight away.
  for (const m of emails) if (!s.teller.some((j) => j.id === m.jobId)) email(m);
  for (const j of s.teller) {
    const mail = emails.find((m) => m.jobId === j.id);
    if (mail) email(mail);
    const last = j.steps.at(-1);
    const reason = last && "reason" in last ? last.reason : "";
    if (j.tampered || j.outcome === "rejected") rows.push({ ok: false, text: <>Forged alert rejected by Teller before any proof: {reason || "DKIM signature doesn't verify"}. Nothing reached the chain.</> });
    else if (j.outcome === "verified") {
      const proved = j.steps.find((x) => x.step === "proved") as { witnessMs: number; proveMs: number } | undefined;
      rows.push({ ok: true, text: <>Merchant&apos;s Teller proved the genuine alert{proved ? ` in ${((proved.witnessMs + proved.proveMs) / 1000).toFixed(1)}s` : ""} and submitted it. {j.tx && <a className="underline" href={txUrl(NET, j.tx)} target="_blank" rel="noreferrer">submit_proof tx</a>}</> });
    } else if (j.steps.some((x) => x.step === "held" || x.step === "failed")) rows.push({ ok: false, text: <>Teller {j.outcome}: {reason}</> });
    else rows.push({ ok: null, text: <>Teller is working: {j.steps.at(-1)?.step ?? "received"}…</> });
  }
  if (s.verification) rows.push({ ok: true, text: <>On-chain: order Verified. Alert nullifier <span className="font-mono">{s.verification.nullifier.slice(0, 12)}…</span> spent for every platform.</> });
  const hook = s.webhooks.find((w) => w.type === "payment_verified");
  if (hook) rows.push({ ok: true, text: <>{name} received a signed <code>payment_verified</code> webhook (signature checked).</> });
  if (s.released) rows.push({ ok: true, text: <>{name} checked <code>is_verified</code> on-chain and released its own escrow (simulated).</> });
  if (!rows.length) return <p className="text-sm text-muted-foreground">Waiting for the buyer&apos;s payment…</p>;
  return (
    <ul className="space-y-2 text-sm">
      <AnimatePresence initial={false}>
        {rows.map((r, i) => (
          <motion.li key={r.key ?? i} initial={{ opacity: 0, x: -6 }} animate={{ opacity: 1, x: 0 }} className="flex gap-2">
            {r.ok === null ? <Loader2 className="mt-0.5 size-4 shrink-0 animate-spin text-muted-foreground" /> : r.ok ? <BadgeCheck className="mt-0.5 size-4 shrink-0 text-verified" /> : <Ban className="mt-0.5 size-4 shrink-0 text-forged" />}
            <div className="min-w-0 flex-1">{r.text}</div>
          </motion.li>
        ))}
      </AnimatePresence>
    </ul>
  );
}

function ReusePanel({ first, otherName }: { first: { p: P; id: string }; otherName: string }) {
  const [busy, setBusy] = useState(false);
  const [res, setRes] = useState<DemoOrderState["reuse"]>(null);
  return (
    <motion.div initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }} className="mt-6 rounded-3xl border border-forged/30 bg-card/70 p-6">
      <p className="flex items-center gap-2 font-display text-xl font-semibold"><Repeat2 className="size-5 text-forged" /> Now try to spend the same alert twice</p>
      <p className="mt-1 text-sm text-muted-foreground">A scammer who paid once sends the same genuine bank alert to a merchant on another platform. Here {otherName} opens an order for the same amount and the same alert is proven again for it.</p>
      {!res ? (
        <Button className="mt-4" variant="outline" disabled={busy} onClick={async () => {
          setBusy(true);
          try { setRes((await api.demoReuse(first.p, first.id)).reuse); } catch (e) { toast.error((e as Error).message); } finally { setBusy(false); }
        }}>{busy ? <Loader2 className="animate-spin" /> : null} Reuse the alert on {otherName}</Button>
      ) : (
        <div className={cn("mt-4 rounded-2xl p-4 text-sm", res.refused ? "bg-verified/10" : "bg-forged/10")}>
          <p className="font-semibold">{res.refused ? "Refused by the contract." : "Not refused."} {res.reason}</p>
          <p className="mt-1 text-muted-foreground">{otherName}&apos;s order was then cancelled{res.cancelTx ? <> (<a className="underline" href={txUrl(NET, res.cancelTx)} target="_blank" rel="noreferrer">tx</a>)</> : null}. The refusal is a simulation, so nobody paid a fee for it.</p>
        </div>
      )}
    </motion.div>
  );
}
