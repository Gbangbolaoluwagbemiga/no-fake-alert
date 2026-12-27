"use client";

import { useEffect, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { BadgeCheck, Check, Copy, Cpu, FileUp, Landmark, Loader2, MailPlus, SearchCheck } from "lucide-react";
import { toast } from "sonner";
import { Buffer } from "buffer";
import { formatNaira, txUrl } from "@nofakealert/sdk";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { BankCheck } from "@/components/app/bank-check";
import { useProver } from "@/hooks/use-prover";
import { api } from "@/lib/api";
import { BANKS_TO_TEST, BETA_BANK_NAMES, RECEIVING_BANKS, type ReceivingBank } from "@/lib/banks";
import { NET } from "@/lib/config";
import { verifyDkimInBrowser } from "@/lib/dkim";
import { cn } from "@/lib/utils";

/** Which demo platform opens these orders. */
const P = "a" as const;
const KEY = "nfa-own-bank-order";
/** Opay's alerts for money sent are proven on /verify; an order needs the alert for money received. */
const TO_TEST = ["Opay", ...BETA_BANK_NAMES, ...BANKS_TO_TEST, "Another bank"];

/** Kept on this device only, so a real transfer can take its time and the tab can be closed. No address is stored. */
interface Saved { id: string; bank: ReceivingBank["id"]; amountKobo: string; expiresAt: number; emailHash: string; salt: string; last4: string; tx?: string }

const load = (): Saved | null => {
  try { return JSON.parse(localStorage.getItem(KEY) ?? "null") as Saved | null; } catch { return null; }
};
const store = (s: Saved | null) => {
  try { if (s) localStorage.setItem(KEY, JSON.stringify(s)); else localStorage.removeItem(KEY); } catch { /* private window: the order lives in memory */ }
};
const salt = () => BigInt("0x" + Array.from(crypto.getRandomValues(new Uint8Array(16)), (x) => x.toString(16).padStart(2, "0")).join(""));
const base64 = (b: Uint8Array) => Buffer.from(b).toString("base64");

/**
 * A platform order paid into the visitor's own bank account: they are the merchant, so real naira
 * only moves between their own accounts. The alert is read and proven here; only the proof leaves.
 */
export function OwnBankOrder({ platform }: { platform: string }) {
  const prover = useProver();
  const [pick, setPick] = useState<string>("GTBANK");
  const [email, setEmail] = useState("");
  const [last4, setLast4] = useState("");
  /** Banks bound by account holder: the name on the account and its full number. Neither leaves this browser. */
  const [holder, setHolder] = useState("");
  const [account, setAccount] = useState("");
  const [naira, setNaira] = useState("100");
  const [order, setOrder] = useState<Saved | null>(null);
  const [busy, setBusy] = useState<"open" | "prove" | "submit" | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [testEml, setTestEml] = useState<string | null>(null);
  // Read after mount: the server has no localStorage, and both renders must match.
  // eslint-disable-next-line react-hooks/set-state-in-effect
  useEffect(() => { setOrder(load()); }, []);

  const keep = (s: Saved | null) => { setOrder(s); store(s); };
  const bank = RECEIVING_BANKS.find((b) => b.id === (order?.bank ?? pick));
  const state = useQuery({
    queryKey: ["own-order", order?.id],
    queryFn: () => api.demoOrder(P, order!.id),
    enabled: !!order,
    refetchInterval: (q) => (q.state.data?.order.status && (q.state.data.released || q.state.dataUpdateCount > 60) ? false : 5_000),
  });
  const paid = state.data?.order.status === 1;

  const open = async () => {
    setProblem(null);
    const n = Number(naira.replace(/,/g, ""));
    const name = holder.trim().replace(/\s+/g, " ").toUpperCase();
    if (bank!.holder) {
      if (!/^[A-Z .'-]{2,46}$/.test(name)) return setProblem("Enter the account name exactly as your bank prints it in its alerts.");
      if (!/^\d{10}$/.test(account)) return setProblem("Enter your 10-digit account number.");
    } else if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim())) return setProblem("Enter the email address your bank sends alerts to.");
    const digits = bank!.holder ? account.slice(6) : last4;
    if (!/^\d{4}$/.test(digits)) return setProblem("Enter the last 4 digits of your account.");
    if (!Number.isInteger(n) || n < 100 || n > 10_000) return setProblem("Enter a whole amount between ₦100 and ₦10,000.");
    setBusy("open");
    try {
      const { initHasher, commitments } = await import("@nofakealert/prover/browser");
      await initHasher();
      const s = salt();
      const emailHash = (bank!.holder ? commitments.accountHolder(account.slice(0, 3), account.slice(7), name, s) : commitments.toAddress(email.trim(), s)).toString(16).padStart(64, "0");
      const { order: o } = await api.ownOrder(P, { bank: bank!.id, naira: n, emailHash, last4: Number(digits) });
      keep({ id: o.id, bank: bank!.id, amountKobo: String(o.amount_kobo), expiresAt: Number(o.expires_at), emailHash, salt: s.toString(), last4: digits });
    } catch (e) { setProblem((e as Error).message); } finally { setBusy(null); }
  };

  const pay = async (eml: string) => {
    if (!order || !bank) return;
    setProblem(null); setBusy("prove");
    try {
      const sig = await verifyDkimInBrowser(eml, await (await fetch(bank.pem)).text(), bank.domain);
      if (!sig.ok) throw new Error(sig.reason);
      const r = await prover.prove(eml, { to: BigInt(order.salt), name: salt() }, "credit", bank.id);
      // The contract checks all of this again. Saying it here gives a readable reason and saves a call.
      const { decodePublicOutputs } = await import("@nofakealert/prover/browser");
      const out = decodePublicOutputs(r.publicInputs);
      if (out.toHash !== BigInt(`0x${order.emailHash}`)) throw new Error(bank.holder ? "This alert is for a different account name or number from the one on this order." : "This alert was sent to a different email address from the one on this order.");
      if (!bank.holder && String(out.accountLast4).padStart(4, "0") !== order.last4) throw new Error("This alert is for a different account from the one on this order.");
      if (out.amountKobo !== BigInt(order.amountKobo)) throw new Error(`This alert is for ${formatNaira(out.amountKobo)}, but the order needs exactly ${formatNaira(BigInt(order.amountKobo))}.`);
      setBusy("submit");
      const { tx } = await api.ownProof(P, order.id, { proof: base64(r.proof), publicInputs: base64(r.publicInputs) });
      keep({ ...order, tx });
      void state.refetch();
    } catch (e) { setProblem((e as Error).message); } finally { setBusy(null); }
  };

  const demoAlert = async () => {
    if (!order) return;
    setProblem(null);
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim())) return setProblem("Enter the same email address again to create the demo alert.");
    try {
      const { eml } = await api.alert({ to: email.trim().toLowerCase(), amountKobo: order.amountKobo, last4: order.last4, senderName: "TESTBANK CUSTOMER", narration: "PLATFORM ORDER", tamper: false });
      await pay(eml);
    } catch (e) { setProblem((e as Error).message); }
  };

  const demo = bank?.id === "TESTBANK";
  const file = (on: (text: string) => void) => (
    <label className={cn("flex cursor-pointer items-center justify-center gap-2 rounded-2xl border border-dashed p-5 text-sm text-muted-foreground hover:bg-muted/40", busy && "pointer-events-none opacity-50")}>
      <FileUp className="size-5" /> Choose the alert (.eml). Gmail: ⋮ → Download message
      <input type="file" accept=".eml,message/rfc822" className="sr-only" data-testid="own-bank-file"
        onChange={async (e) => { const f = e.target.files?.[0]; e.target.value = ""; if (!f) return; if (f.size > 2_000_000) return void toast.error("That file is too big to be a bank alert email."); on(await f.text()); }} />
    </label>
  );

  return (
    <section id="own-bank" className="mt-14 scroll-mt-24" data-testid="own-bank">
      <h2 className="font-display text-3xl font-semibold">Use your own bank account</h2>
      <p className="mt-2 max-w-3xl text-muted-foreground">
        Here you are the merchant. Open an order, send the exact amount from any bank to <b className="text-foreground">your own account</b>, and prove the alert your bank emails you. The naira is real, but it only moves between your own accounts: we never hold it and can&apos;t refund it. The platform is still fictional and runs on testnet.
      </p>
      <div className="mt-6 rounded-3xl border bg-card/70 p-6">
        {!order && (
          <>
            <p className="flex items-center gap-2 text-sm font-semibold"><Landmark className="size-4 text-verified" /> Which bank receives the money?</p>
            <div className="mt-3 flex flex-wrap gap-2" role="radiogroup" aria-label="Your bank">
              {[...RECEIVING_BANKS.map((b) => ({ id: b.id as string, name: b.name, live: true })), ...TO_TEST.map((n) => ({ id: n, name: n, live: false }))].map((b) => (
                <button key={b.id} type="button" role="radio" aria-checked={pick === b.id} onClick={() => { setPick(b.id); setProblem(null); setTestEml(null); }}
                  className={cn("flex items-center gap-1.5 rounded-full border px-3 py-1.5 text-sm transition", pick === b.id ? "border-verified bg-verified/10" : "hover:bg-secondary/60", !b.live && "text-muted-foreground")}>
                  {b.live ? <Check className="size-3.5 text-verified" /> : <SearchCheck className="size-3.5" />} {b.name}
                </button>
              ))}
            </div>
            <p className="mt-2 text-xs text-muted-foreground"><Check className="inline size-3 text-verified" /> can pay an order now · <SearchCheck className="inline size-3" /> open for testing: check whether it can be added</p>

            {bank ? (
              <>
                <div className="mt-5 grid gap-3 sm:grid-cols-3">
                  {bank.holder ? (
                    <>
                      <Field id="own-holder" label="Account name, as on your alerts" value={holder} on={setHolder} />
                      <Field id="own-account" label="Your account number (10 digits)" value={account} on={(v) => setAccount(v.replace(/\D/g, "").slice(0, 10))} numeric />
                    </>
                  ) : (
                    <>
                      <Field id="own-email" label="Email your bank sends alerts to" value={email} on={setEmail} type="email" />
                      <Field id="own-last4" label="Your account, last 4 digits" value={last4} on={(v) => setLast4(v.replace(/\D/g, "").slice(0, 4))} numeric />
                    </>
                  )}
                  <Field id="own-naira" label="About how much (₦100 to ₦10,000)" value={naira} on={setNaira} numeric />
                </div>
                <p className="mt-3 text-xs text-muted-foreground">{bank.holder ? "Your name and account number stay in this browser: only a scrambled version of them and the last 4 digits are sent. Zenith's alerts go by name, so type it in the same order." : "Your address stays in this browser: only a scrambled version is sent."} The bank, the last 4 digits and the amount are public on Stellar. The contract adds ₦1 to ₦999 to make the amount unique.</p>
                <Button className="mt-4 gap-2" disabled={!!busy} onClick={open}>{busy === "open" && <Loader2 className="animate-spin" />} Open an order to my account</Button>
              </>
            ) : (
              <div className="mt-5 space-y-3 text-sm" data-testid="own-bank-unsupported">
                <p className="text-naira">
                  {pick === "Opay" ? "Opay alerts for money you sent already work on the Verify page. An order needs the alert for money you received, and we haven't checked one yet." : `${pick === "Another bank" ? "Other banks" : pick} can't pay an order yet: we haven't checked a real alert.`} Load one for money you received to see whether it can be added. Don&apos;t send money for this.
                </p>
                {file(setTestEml)}
                {testEml && <BankCheck key={testEml} eml={testEml} />}
              </div>
            )}
          </>
        )}

        {order && bank && (
          <div className="space-y-4">
            <div className="rounded-2xl bg-secondary/60 p-4">
              <p className="text-xs uppercase tracking-wider text-muted-foreground">{demo ? "Demo order for exactly" : "Send exactly"}</p>
              <p className="flex items-center gap-2 font-display text-3xl font-semibold tabular" data-testid="own-bank-amount">{formatNaira(BigInt(order.amountKobo))}
                <Button size="icon" variant="ghost" aria-label="Copy the amount" onClick={() => { void navigator.clipboard.writeText((BigInt(order.amountKobo) / 100n).toString()); toast.success("Amount copied"); }}><Copy /></Button>
              </p>
              <p className="mt-1 text-sm text-muted-foreground">To your own {bank.name} account ••••{order.last4}{demo ? "" : ", from any bank"} · {platform} order <span className="font-mono">{order.id.slice(0, 10)}…</span></p>
              {!paid && <p className="mt-1 text-xs text-muted-foreground">The order accepts proofs until {new Date(order.expiresAt * 1000).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}. You can close this page and come back on this device. If the transfer is late, the money is still in your account.</p>}
            </div>

            {!paid && (demo ? (
              <div className="space-y-2">
                <Field id="own-email" label="Email you entered" value={email} on={setEmail} type="email" />
                <Button className="gap-2" disabled={!!busy} onClick={demoAlert}><MailPlus /> Create TestBank&apos;s alert and prove it</Button>
                <p className="text-xs text-muted-foreground">TestBank is our demo bank: it signs this alert for you and no money moves. The proof and the on-chain check are real.</p>
              </div>
            ) : file((t) => void pay(t)))}

            {busy === "prove" && <p className="flex items-center gap-2 text-sm text-muted-foreground"><Cpu className="size-4 animate-pulse text-verified" /> Proving the alert in this browser. Keep this tab open: about a minute on a laptop, longer on a phone. The email isn&apos;t uploaded.</p>}
            {busy === "submit" && <p className="flex items-center gap-2 text-sm text-muted-foreground"><Loader2 className="size-4 animate-spin" /> Proof ready. Stellar is checking it…</p>}
            {paid && (
              <div className="rounded-2xl border border-verified/30 bg-verified/8 p-4" data-testid="own-bank-paid">
                <p className="flex items-center gap-2 font-semibold text-verified"><BadgeCheck className="size-5" /> {demo ? "Demo payment proven on Stellar" : "Real bank payment proven on Stellar"}</p>
                <p className="mt-1 text-sm text-muted-foreground">
                  The order is marked paid, and this alert can&apos;t be used again.{state.data?.released ? ` ${platform} got its signed webhook and released its own escrow (simulated).` : ""}{" "}
                  {order.tx && <a className="underline" href={txUrl(NET, order.tx)} target="_blank" rel="noreferrer">See the transaction</a>}
                </p>
              </div>
            )}
            <Button variant="ghost" size="sm" disabled={!!busy} onClick={() => { keep(null); setProblem(null); prover.reset(); }}>{paid ? "Open another order" : "Start over (only if you haven't sent the money)"}</Button>
          </div>
        )}
        {problem && <p className="mt-4 rounded-2xl border border-forged/40 bg-forged/8 p-4 text-sm text-forged" role="alert">{problem}</p>}
      </div>
    </section>
  );
}

function Field({ id, label, value, on, type, numeric }: { id: string; label: string; value: string; on: (v: string) => void; type?: string; numeric?: boolean }) {
  return (
    <div className="space-y-1.5">
      <Label htmlFor={id} className="text-xs">{label}</Label>
      <Input id={id} type={type} inputMode={numeric ? "numeric" : undefined} autoComplete="off" value={value} onChange={(e) => on(e.target.value)} />
    </div>
  );
}
