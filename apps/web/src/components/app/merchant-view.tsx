"use client";

import { useMemo, useState } from "react";
import Link from "next/link";
import { motion } from "motion/react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Bot, Coins, Cpu, FileUp, Loader2, Pause, Play, Plus, ShieldCheck, Store, Terminal, Wallet } from "lucide-react";
import { toast } from "sonner";
import { Buffer } from "buffer";
import { decodeReference, formatAsset, formatNaira, nairaFor, parseAsset, shortAddress, type DealView } from "@nofakealert/sdk";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Skeleton } from "@/components/ui/skeleton";
import { ConnectButton } from "@/components/app/connect-button";
import { CopyButton } from "@/components/app/copy";
import { chain, useAds } from "@/lib/chain";
import { api } from "@/lib/api";
import { writer } from "@/lib/actions";
import { useWallet } from "@/lib/wallet";
import { useProver } from "@/hooks/use-prover";
import { NET } from "@/lib/config";
import { cn } from "@/lib/utils";

/** The merchant's private alert profile. Kept only in this browser: the chain sees salted hashes. */
interface Profile { alertAddress: string; name: string; last4: string; toSalt: string; nameSalt: string }

const salt = () => "0x" + Array.from(crypto.getRandomValues(new Uint8Array(16)), (b) => b.toString(16).padStart(2, "0")).join("");
const key = (addr: string) => `nfa.merchant.${addr}`;

function loadProfile(address: string): Profile {
  const raw = localStorage.getItem(key(address));
  return raw ? (JSON.parse(raw) as Profile) : { alertAddress: "", name: "", last4: "", toSalt: salt(), nameSalt: salt() };
}

/** The merchant's local profile (salts stay on this device), reloaded when the wallet changes. */
function useProfile(address: string | null) {
  const [state, setState] = useState<{ address: string | null; p: Profile | null }>({ address: null, p: null });
  // Adjust state while rendering when the wallet changes (React's recommended pattern, no effect needed).
  if (address !== state.address) setState({ address, p: address ? loadProfile(address) : null });
  const save = (next: Profile) => { if (address) localStorage.setItem(key(address), JSON.stringify(next)); setState({ address, p: next }); };
  return [state.address === address ? state.p : null, save] as const;
}

async function usdcBalance(addr: string) {
  const { Contract, nativeToScVal, rpc, scValToNative, TransactionBuilder, Account } = await import("@stellar/stellar-sdk");
  const server = new rpc.Server(NET.rpcUrl);
  const tx = new TransactionBuilder(new Account("GAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAWHF", "0"), { fee: "100", networkPassphrase: NET.networkPassphrase })
    .addOperation(new Contract(NET.contracts.usdc).call("balance", nativeToScVal(addr, { type: "address" }))).setTimeout(30).build();
  const sim = await server.simulateTransaction(tx);
  return rpc.Api.isSimulationSuccess(sim) && sim.result ? BigInt(scValToNative(sim.result.retval)) : 0n;
}

const hex32 = (v: bigint) => Buffer.from(v.toString(16).padStart(64, "0"), "hex");

export function MerchantView() {
  const w = useWallet();
  if (w.status !== "connected" || !w.address) {
    return (
      <div className="relative">
        <div className="bg-aurora absolute inset-x-0 top-0 -z-10 h-96" />
        <div className="mx-auto flex min-h-[60vh] max-w-3xl flex-col items-center justify-center px-4 py-16 text-center">
          <div className="mb-6 flex size-14 items-center justify-center rounded-2xl bg-verified/12 text-verified ring-1 ring-verified/30"><Store className="size-7" /></div>
          <h1 className="font-display text-4xl font-semibold sm:text-5xl">Sell USDC without reading a single screenshot.</h1>
          <p className="mt-4 max-w-xl text-muted-foreground">Post an ad with USDC locked in the escrow. Teller watches your bank alerts and releases each trade the moment the naira lands, with a proof anyone can check.</p>
          <div className="mt-8"><ConnectButton size="lg" /></div>
        </div>
      </div>
    );
  }
  return <Dashboard address={w.address} />;
}

function Dashboard({ address }: { address: string }) {
  const w = useWallet();
  const qc = useQueryClient();
  const [profile, saveProfile] = useProfile(address);
  const ads = useAds();
  const mine = useMemo(() => (ads.data ?? []).filter((a) => a.merchant === address), [ads.data, address]);
  const bal = useQuery({ queryKey: ["usdc", address], queryFn: () => usdcBalance(address), refetchInterval: 15_000 });
  const deals = useQuery({
    queryKey: ["my-deals", address],
    queryFn: async () => (await chain.recentDeals(80)).filter((d) => d.merchant === address),
    refetchInterval: 8_000,
  });
  const [busy, setBusy] = useState<string | null>(null);

  const run = async (label: string, fn: () => Promise<unknown>, ok: string) => {
    setBusy(label);
    const t = toast.loading(`${label}: confirm with your passkey…`);
    try { await fn(); toast.success(ok, { id: t }); await qc.invalidateQueries(); }
    catch (e) { toast.error((e as Error).message, { id: t }); }
    finally { setBusy(null); }
  };

  const faucet = () => run("Faucet", async () => { const r = await api.faucet(address); return r; }, "25 testnet USDC on its way");

  return (
    <div className="relative">
      <div className="bg-aurora absolute inset-x-0 top-0 -z-10 h-80" />
      <div className="mx-auto max-w-7xl px-4 py-10 sm:px-6 sm:py-14">
        <div className="flex flex-col gap-4 md:flex-row md:items-end md:justify-between">
          <div>
            <p className="mb-2 text-xs font-semibold uppercase tracking-[0.2em] text-verified">Merchant dashboard</p>
            <h1 className="font-display text-4xl font-semibold sm:text-5xl">Your desk</h1>
          </div>
          <div className="flex items-center gap-3 rounded-2xl border bg-card/70 px-4 py-3">
            <Wallet className="size-5 text-verified" />
            <div>
              <p className="text-xs text-muted-foreground">Wallet USDC</p>
              <p className="font-display text-xl font-semibold tabular">{bal.data === undefined ? "–" : formatAsset(bal.data)}</p>
            </div>
            <Button size="sm" variant="outline" className="ml-2 gap-1.5" disabled={!!busy} onClick={faucet}><Coins /> Get test USDC</Button>
          </div>
        </div>

        <div className="mt-8 grid gap-6 lg:grid-cols-[1fr_1.15fr]">
          <div className="space-y-6">
            {profile && <CreateAd address={address} profile={profile} saveProfile={saveProfile} balance={bal.data ?? 0n} busy={busy} run={run} submit={w.submit} />}
            {profile && <TellerSetup address={address} profile={profile} adIds={mine.map((a) => a.id)} />}
          </div>
          <div className="space-y-6">
            <section className="rounded-3xl border bg-card/70 p-6">
              <p className="mb-4 flex items-center gap-2 font-semibold"><Store className="size-4 text-verified" /> Your ads</p>
              {ads.isLoading && <Skeleton className="h-24" />}
              {!ads.isLoading && mine.length === 0 && <p className="text-sm text-muted-foreground">No ads yet. Create one to start selling USDC.</p>}
              <div className="space-y-3">
                {mine.map((a) => (
                  <div key={a.id} className="flex flex-wrap items-center gap-4 rounded-2xl border bg-background/50 p-4">
                    <div className="min-w-0 flex-1">
                      <p className="font-medium">Ad #{a.id} · <span className="text-naira">{formatNaira(a.rate_kobo)}</span>/USDC</p>
                      <p className="text-xs text-muted-foreground">{formatAsset(a.liquidity)} available · {formatAsset(a.locked)} in deals · bond {formatAsset(a.bond_reserve)} · Teller {a.teller_signer ? shortAddress(a.teller_signer) : "off"}</p>
                    </div>
                    <span className={cn("rounded-full border px-2.5 py-0.5 text-xs", a.active ? "border-verified/40 text-verified" : "text-muted-foreground")}>{a.active ? "live" : "paused"}</span>
                    <Button size="sm" variant="outline" className="gap-1.5" disabled={!!busy}
                      onClick={() => run(a.active ? "Pause ad" : "Resume ad", async () => w.submit(await writer().set_ad_active({ ad_id: a.id, active: !a.active })), a.active ? "Ad paused" : "Ad live")}>
                      {a.active ? <Pause /> : <Play />} {a.active ? "Pause" : "Resume"}
                    </Button>
                  </div>
                ))}
              </div>
            </section>
            <OpenDeals deals={deals.data ?? []} loading={deals.isLoading} profile={profile} busy={busy} run={run} submit={w.submit} />
          </div>
        </div>
      </div>
    </div>
  );
}

type Run = (label: string, fn: () => Promise<unknown>, ok: string) => Promise<void>;
type Submit = ReturnType<typeof useWallet>["submit"];

function CreateAd({ address, profile, saveProfile, balance, busy, run, submit }: { address: string; profile: Profile; saveProfile: (p: Profile) => void; balance: bigint; busy: string | null; run: Run; submit: Submit }) {
  const [f, setF] = useState({ rate: "1600", min: "1", max: "50", liquidity: "20", teller: "" });
  const set = (k: keyof typeof f) => (e: React.ChangeEvent<HTMLInputElement>) => setF({ ...f, [k]: e.target.value });
  const ready = /\S+@\S+\.\S+/.test(profile.alertAddress) && /^\d{4}$/.test(profile.last4) && /^[A-Z .'-]{2,40}$/.test(profile.name);

  const create = () => run("Create ad", async () => {
    const { initHasher, commitments } = await import("@nofakealert/prover/browser");
    await initHasher();
    const liquidity = parseAsset(f.liquidity);
    if (liquidity > balance) throw new Error("Not enough USDC in your wallet. Use the faucet first.");
    const teller = f.teller.trim();
    if (teller && !/^G[A-Z2-7]{55}$/.test(teller)) throw new Error("The Teller key must be a G… address (the scoped teller key, not your wallet).");
    const before = (await chain.adCount());
    await submit(await writer().create_ad({
      merchant: address, side: 0, asset: NET.contracts.usdc,
      rate_kobo: BigInt(Math.round(Number(f.rate) * 100)), min_amount: parseAsset(f.min), max_amount: parseAsset(f.max),
      recipient: {
        bank_id: "TESTBANK",
        email_hash: hex32(commitments.toAddress(profile.alertAddress, BigInt(profile.toSalt))),
        last4: Number(profile.last4),
        name_hash: hex32(commitments.name(profile.name, BigInt(profile.nameSalt))),
      },
      teller_signer: teller || undefined,
    }));
    let adId = -1;
    for (let i = (await chain.adCount()) - 1; i >= before; i--) if ((await chain.ad(i)).merchant === address) { adId = i; break; }
    if (adId < 0) throw new Error("Ad created, but not found yet. Refresh in a moment.");
    await submit(await writer().deposit_liquidity({ ad_id: adId, amount: liquidity }));
  }, "Ad live with USDC locked in the escrow");

  return (
    <section className="rounded-3xl border bg-card/70 p-6">
      <p className="mb-1 flex items-center gap-2 font-semibold"><Plus className="size-4 text-verified" /> Create an ad</p>
      <p className="mb-5 text-xs text-muted-foreground">Your bank details stay on this device; the escrow stores only salted hashes. TestBank is the only bank live today.</p>
      <div className="grid gap-3">
        <div className="grid grid-cols-2 gap-3">
          <F label="Alert inbox (your bank emails it)" value={profile.alertAddress} onChange={(e) => saveProfile({ ...profile, alertAddress: e.target.value.trim().toLowerCase() })} />
          <F label="Account last 4" value={profile.last4} onChange={(e) => saveProfile({ ...profile, last4: e.target.value.replace(/\D/g, "").slice(0, 4) })} mono />
        </div>
        <F label="Account name (as the bank prints it)" value={profile.name} onChange={(e) => saveProfile({ ...profile, name: e.target.value.toUpperCase() })} />
        <div className="grid grid-cols-3 gap-3">
          <F label="Rate ₦/USDC" value={f.rate} onChange={set("rate")} mono />
          <F label="Min USDC" value={f.min} onChange={set("min")} mono />
          <F label="Max USDC" value={f.max} onChange={set("max")} mono />
        </div>
        <div className="grid grid-cols-2 gap-3">
          <F label="USDC to lock now" value={f.liquidity} onChange={set("liquidity")} mono />
          <F label="Teller key (optional, G…)" value={f.teller} onChange={set("teller")} mono />
        </div>
        <Button size="lg" className="mt-1 gap-2" disabled={!ready || !!busy} onClick={create}>
          {busy === "Create ad" ? <Loader2 className="animate-spin" /> : <ShieldCheck />} Create ad and lock USDC
        </Button>
        {!ready && <p className="text-xs text-muted-foreground">Fill in your alert inbox, last 4 digits and account name (capital letters only) first.</p>}
        {f.rate && f.min && <p className="text-xs text-muted-foreground">A {f.min} USDC trade asks the buyer for about {(() => { try { return formatNaira(nairaFor(parseAsset(f.min), BigInt(Math.round(Number(f.rate) * 100)))); } catch { return "–"; } })()} plus a unique ₦1–₦999.</p>}
      </div>
    </section>
  );
}

function OpenDeals({ deals, loading, profile, busy, run, submit }: { deals: DealView[]; loading: boolean; profile: Profile | null; busy: string | null; run: Run; submit: Submit }) {
  const open = deals.filter((d) => d.state < 3);
  const prover = useProver();
  const [target, setTarget] = useState<bigint | null>(null);

  const proveAndRelease = async (d: DealView, file: File) => {
    if (!profile) return;
    setTarget(d.id);
    await run("Release with proof", async () => {
      const r = await prover.prove(await file.text(), { to: BigInt(profile.toSalt), name: BigInt(profile.nameSalt) });
      const inputs: Buffer[] = [];
      for (let i = 0; i < r.publicInputs.length; i += 32) inputs.push(Buffer.from(r.publicInputs.subarray(i, i + 32)));
      await submit(await writer().release_with_proof({ deal_id: d.id, circuit_id: NET.circuits.testbankCredit, proof: Buffer.from(r.proof), public_inputs: inputs }));
    }, "Proof verified on Stellar. USDC released to the buyer.");
    setTarget(null);
  };

  return (
    <section className="rounded-3xl border bg-card/70 p-6">
      <p className="mb-1 flex items-center gap-2 font-semibold"><Cpu className="size-4 text-verified" /> Open deals</p>
      <p className="mb-4 text-xs text-muted-foreground">No Teller running? Drop the bank&apos;s alert email (.eml) on a deal: it&apos;s proven in this browser and the escrow releases on a valid proof.</p>
      {loading && <Skeleton className="h-20" />}
      {!loading && open.length === 0 && <p className="text-sm text-muted-foreground">No open deals.</p>}
      <div className="space-y-3">
        {open.map((d) => (
          <motion.div key={d.id.toString()} layout className="rounded-2xl border bg-background/50 p-4">
            <div className="flex flex-wrap items-center gap-3">
              <Link href={`/deal/${d.id}`} className="font-mono text-sm hover:underline">#{d.id.toString()}</Link>
              <span className="font-medium text-naira tabular">{formatNaira(d.naira_kobo)}</span>
              <span className="text-sm text-muted-foreground">{formatAsset(d.amount)} USDC · {decodeReference(d.reference)}</span>
              <div className="ml-auto flex gap-2">
                <label className={cn("inline-flex cursor-pointer items-center gap-1.5 rounded-lg border px-3 py-1.5 text-sm hover:bg-secondary", busy && "pointer-events-none opacity-50")}>
                  <FileUp className="size-4" /> Prove .eml
                  <input type="file" accept=".eml,message/rfc822" className="hidden" onChange={(e) => { const file = e.target.files?.[0]; if (file) void proveAndRelease(d, file); e.target.value = ""; }} />
                </label>
                <Button size="sm" variant="outline" disabled={!!busy} onClick={() => run("Release manually", async () => submit(await writer().release_manual({ deal_id: d.id })), "Released manually")}>Release manually</Button>
              </div>
            </div>
            {target === d.id && prover.state.status === "running" && <p className="mt-2 flex items-center gap-2 text-xs text-verified"><Loader2 className="size-3.5 animate-spin" /> {prover.state.stage}…</p>}
            {target === d.id && prover.state.status === "error" && <p className="mt-2 text-xs text-forged">{prover.state.message}</p>}
          </motion.div>
        ))}
      </div>
    </section>
  );
}

function TellerSetup({ address, profile, adIds }: { address: string; profile: Profile; adIds: number[] }) {
  const env = [
    "# Run Teller on your own machine. It holds only the scoped teller key.",
    "stellar keys generate my-teller --network testnet --fund",
    "TELLER_SECRET=$(stellar keys secret my-teller) \\",
    `MERCHANT_ADDRESS=${address} \\`,
    `AD_IDS=${adIds.join(",") || "<your ad id>"} \\`,
    `ALERT_ADDRESS=${profile.alertAddress || "<your alert inbox>"} \\`,
    `TO_SALT=${profile.toSalt} NAME_SALT=${profile.nameSalt} \\`,
    "pnpm --filter @nofakealert/teller start",
  ].join("\n");
  return (
    <section className="rounded-3xl border bg-card/70 p-6">
      <p className="mb-1 flex items-center gap-2 font-semibold"><Bot className="size-4 text-verified" /> Auto-release with Teller</p>
      <p className="mb-4 text-xs text-muted-foreground">Teller watches a folder or inbox, proves each alert locally and releases the matching deal. Put its public key on your ad; it can only send heartbeats and raise flags, never move funds.</p>
      <div className="relative overflow-hidden rounded-2xl bg-[oklch(0.11_0.01_170)]">
        <div className="absolute right-2 top-2"><CopyButton value={env} label="Teller command" className="size-7 border-white/10 bg-transparent" /></div>
        <pre className="overflow-x-auto p-4 pr-12 font-mono text-[11px] leading-relaxed text-white/80"><Terminal className="mb-2 size-4 text-white/40" />{env}</pre>
      </div>
      <p className="mt-3 text-[11px] text-muted-foreground">Your salts are stored only in this browser. Back them up: without them a proof can&apos;t bind your inbox.</p>
    </section>
  );
}

function F({ label, mono, ...p }: { label: string; mono?: boolean } & React.InputHTMLAttributes<HTMLInputElement>) {
  const id = label.replace(/\W+/g, "-").toLowerCase();
  return (
    <div className="grid gap-1.5">
      <Label htmlFor={id} className="text-xs text-muted-foreground">{label}</Label>
      <Input id={id} {...p} className={cn(mono && "font-mono")} />
    </div>
  );
}
