"use client";

import { useMemo, useState } from "react";
import Link from "next/link";
import { motion } from "motion/react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowLeftRight, Bot, Coins, Cpu, FileUp, Layers, Loader2, Pause, Play, Plus, ShieldCheck, Store, Terminal, Wallet } from "lucide-react";
import { toast } from "sonner";
import { Buffer } from "buffer";
import { CCTP_TESTNET, assetSymbol, cctpHookData, decodeReference, forwarderBytes32, formatAsset, formatNaira, maxUniqueOffset, nairaFor, parseAsset, shortAddress, type DealView } from "@nofakealert/sdk";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Skeleton } from "@/components/ui/skeleton";
import { LoadError, neverLoaded } from "@/components/app/load-error";
import { ConnectButton } from "@/components/app/connect-button";
import { TelegramButton } from "@/components/app/telegram-connect";
import { CopyButton } from "@/components/app/copy";
import { chain, tokenBalance, useAds, usdcBalance } from "@/lib/chain";
import { api } from "@/lib/api";
import { writer } from "@/lib/actions";
import { useWallet } from "@/lib/wallet";
import { useProver } from "@/hooks/use-prover";
import { NET } from "@/lib/config";
import { cn } from "@/lib/utils";
import { OnboardingWizard, setupVerified, type MerchantProfile } from "@/components/app/onboarding-wizard";
import { TellerCloud } from "@/components/app/teller-cloud";

/** The merchant's private alert profile. Kept only in this browser: the chain sees salted hashes. */
type Profile = MerchantProfile;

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
            <div className="mt-4"><TelegramButton address={address} /></div>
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
            {profile && <OnboardingWizard profile={profile} save={saveProfile} />}
            {profile && <CreateAd address={address} profile={profile} balance={bal.data ?? 0n} busy={busy} run={run} submit={w.submit} />}
            {profile && <TellerSetup address={address} profile={profile} adIds={mine.map((a) => a.id)} busy={busy} run={run} submit={w.submit} />}
            <CrossChainDeposit address={address} />
          </div>
          <div className="space-y-6">
            <section className="rounded-3xl border bg-card/70 p-6">
              <p className="mb-4 flex items-center gap-2 font-semibold"><Store className="size-4 text-verified" /> Your ads</p>
              {ads.isLoading && !neverLoaded(ads) && <Skeleton className="h-24" />}
              {neverLoaded(ads) && <LoadError what="your ads" onRetry={() => void ads.refetch()} />}
              {ads.data && mine.length === 0 && <p className="text-sm text-muted-foreground">No ads yet. Create one to start selling USDC.</p>}
              <div className="space-y-3">
                {mine.map((a) => (
                  <div key={a.id} className="flex flex-wrap items-center gap-4 rounded-2xl border bg-background/50 p-4">
                    <div className="min-w-0 flex-1">
                      <p className="font-medium">Ad #{a.id} · <span className="text-naira">{formatNaira(a.rate_kobo)}</span>/{assetSymbol(NET, a.asset)} <AdTier id={a.id} sym={assetSymbol(NET, a.asset)} /></p>
                      <p className="text-xs text-muted-foreground">{formatAsset(a.liquidity)} available · {formatAsset(a.locked)} in deals · bond {formatAsset(a.bond_reserve)} · Teller {a.teller_signer ? shortAddress(a.teller_signer) : "off"}</p>
                    </div>
                    <StakeReserve adId={a.id} sym={assetSymbol(NET, a.asset)} busy={busy} run={run} submit={w.submit} />
                    <span className={cn("rounded-full border px-2.5 py-0.5 text-xs", a.active ? "border-verified/40 text-verified" : "text-muted-foreground")}>{a.active ? "live" : "paused"}</span>
                    <Button size="sm" variant="outline" className="gap-1.5" disabled={!!busy}
                      onClick={() => run(a.active ? "Pause ad" : "Resume ad", async () => w.submit(await writer().set_ad_active({ ad_id: a.id, active: !a.active })), a.active ? "Ad paused" : "Ad live")}>
                      {a.active ? <Pause /> : <Play />} {a.active ? "Pause" : "Resume"}
                    </Button>
                  </div>
                ))}
              </div>
            </section>
            {neverLoaded(deals) && <LoadError what="your deals" onRetry={() => void deals.refetch()} />}
            <OpenDeals deals={deals.data ?? []} loading={!deals.data} profile={profile} busy={busy} run={run} submit={w.submit} />
          </div>
        </div>
      </div>
    </div>
  );
}

type Run = (label: string, fn: () => Promise<unknown>, ok: string) => Promise<void>;

/**
 * Deposit from another chain with Circle CCTP: burn USDC on Ethereum Sepolia or Base Sepolia
 * toward Stellar, then claim it here. Circle's forwarder mints it straight to this wallet,
 * ready to lock into an ad. The burn parameters below are the only ones that work: any other
 * mint recipient or caller strands the funds on Circle's side.
 */
function CrossChainDeposit({ address }: { address: string }) {
  const qc = useQueryClient();
  const [source, setSource] = useState<"base-sepolia" | "ethereum-sepolia">("base-sepolia");
  const [burnTx, setBurnTx] = useState("");
  const [state, setState] = useState<{ busy: boolean; note: string | null; tx: string | null }>({ busy: false, note: null, tx: null });
  const fwd = forwarderBytes32();
  const hook = cctpHookData(address);
  const claim = async () => {
    setState({ busy: true, note: "Asking Circle for the attestation…", tx: null });
    try {
      for (let i = 0; i < 120; i++) {
        const r = await api.cctpClaim({ source, burnTx: burnTx.trim(), recipient: address });
        if (!r.pending) {
          setState({ busy: false, note: `${r.usdc} USDC minted to your wallet. Lock it into an ad above.`, tx: r.tx });
          toast.success(`${r.usdc} USDC arrived from ${source}`);
          await qc.invalidateQueries();
          return;
        }
        setState({ busy: true, note: `${r.message} Checking again every 10 s.`, tx: null });
        await new Promise((res) => setTimeout(res, 10_000));
      }
      throw new Error("Still no attestation after 20 minutes. Try the claim again later.");
    } catch (e) {
      setState({ busy: false, note: null, tx: null });
      toast.error((e as Error).message);
    }
  };
  return (
    <section className="rounded-3xl border bg-card/70 p-6" data-testid="cctp-deposit">
      <p className="mb-1 flex items-center gap-2 font-semibold"><ArrowLeftRight className="size-4 text-verified" /> Deposit USDC from another chain</p>
      <p className="mb-4 text-xs text-muted-foreground">Circle CCTP (testnet): burn USDC on {source === "base-sepolia" ? "Base Sepolia" : "Ethereum Sepolia"} with <span className="font-mono">depositForBurnWithHook</span> to Stellar (domain 27), then paste the burn transaction. Or run <span className="font-mono">pnpm --filter @nofakealert/scripts cctp-deposit</span>.</p>
      <div className="mb-3 flex gap-2 text-xs">
        {(["base-sepolia", "ethereum-sepolia"] as const).map((x) => (
          <button key={x} type="button" onClick={() => setSource(x)} className={cn("rounded-full border px-3 py-1", source === x ? "border-verified bg-verified/10 text-verified" : "text-muted-foreground")}>{x}</button>
        ))}
      </div>
      <dl className="mb-4 space-y-1.5 rounded-2xl border bg-background/50 p-3 font-mono text-[11px]">
        {[
          ["TokenMessengerV2", CCTP_TESTNET.sources[source].tokenMessenger],
          ["destinationDomain", "27"],
          ["mintRecipient = destinationCaller", fwd],
          ["burnToken (USDC)", CCTP_TESTNET.sources[source].usdc],
          ["minFinalityThreshold", "2000"],
          ["hookData (your wallet)", hook],
        ].map(([k, v]) => (
          <div key={k} className="flex items-start gap-2"><dt className="w-48 shrink-0 text-muted-foreground">{k}</dt><dd className="flex min-w-0 flex-1 items-start gap-2 break-all"><span className="min-w-0 flex-1">{v}</span><CopyButton value={v!} /></dd></div>
        ))}
      </dl>
      <div className="flex gap-2">
        <Input className="font-mono text-xs" placeholder="0x… burn transaction hash" value={burnTx} onChange={(e) => setBurnTx(e.target.value)} />
        <Button disabled={state.busy || !/^0x[0-9a-fA-F]{64}$/.test(burnTx.trim())} onClick={claim} className="gap-1.5">
          {state.busy ? <Loader2 className="animate-spin" /> : <ArrowLeftRight />} Claim
        </Button>
      </div>
      {state.note && <p className="mt-2 text-xs text-muted-foreground">{state.note} {state.tx && <a className="text-verified underline" href={`https://stellar.expert/explorer/testnet/tx/${state.tx}`} target="_blank" rel="noreferrer">View tx</a>}</p>}
    </section>
  );
}

const TIER_NAMES = ["Untiered", "Starter", "Verified", "Pro"];

/** The ad's staking tier from the escrow, and what more reserve would unlock. */
function AdTier({ id, sym }: { id: number; sym: string }) {
  const tier = useQuery({ queryKey: ["ad-tier", id], queryFn: () => chain.adTier(id), refetchInterval: 15_000 });
  if (!tier.data) return null;
  const { tier: n, max_deal, next_min_reserve } = tier.data;
  return (
    <span className="ml-1 inline-flex items-center gap-1 rounded-full border border-verified/40 px-2 py-0.5 align-middle text-[10px] text-verified" data-testid="my-ad-tier"
      title={next_min_reserve !== undefined ? `Stake ${formatAsset(next_min_reserve)} ${sym} in bond reserve for the next tier.` : "Top tier."}>
      <Layers className="size-3" /> {TIER_NAMES[n] ?? `Tier ${n}`} · up to {formatAsset(max_deal)} {sym}/deal
    </span>
  );
}

/** Adds bond reserve to an ad: it pays "not received" bonds and raises the ad's tier. */
function StakeReserve({ adId, sym, busy, run, submit }: { adId: number; sym: string; busy: string | null; run: Run; submit: Submit }) {
  const [amt, setAmt] = useState("5");
  return (
    <div className="flex items-center gap-1.5">
      <Input className="h-8 w-16 font-mono text-xs" value={amt} onChange={(e) => setAmt(e.target.value)} aria-label={`Reserve to stake on ad ${adId}`} />
      <Button size="sm" variant="outline" className="gap-1" disabled={!!busy}
        onClick={() => run("Stake reserve", async () => submit(await writer().deposit_bond_reserve({ ad_id: adId, amount: parseAsset(amt) })), `Staked ${amt} ${sym} as bond reserve`)}>
        <Layers /> Stake
      </Button>
    </div>
  );
}
type Submit = ReturnType<typeof useWallet>["submit"];

function CreateAd({ address, profile, balance, busy, run, submit }: { address: string; profile: Profile; balance: bigint; busy: string | null; run: Run; submit: Submit }) {
  const [f, setF] = useState({ rate: "1600", min: "1", max: "50", liquidity: "20", teller: "" });
  const [asset, setAsset] = useState<"USDC" | "EURC">("USDC");
  const token = asset === "EURC" ? NET.contracts.eurc : NET.contracts.usdc;
  const assetBal = useQuery({ queryKey: ["bal", address, token], queryFn: () => tokenBalance(address, token), refetchInterval: 15_000 });
  const set = (k: keyof typeof f) => (e: React.ChangeEvent<HTMLInputElement>) => setF({ ...f, [k]: e.target.value });
  const ready = setupVerified(profile);

  const create = () => run("Create ad", async () => {
    if (!setupVerified(profile)) throw new Error("Finish the alert check first: your details changed since the last one.");
    const { initHasher, commitments } = await import("@nofakealert/prover/browser");
    await initHasher();
    const liquidity = parseAsset(f.liquidity);
    const have = asset === "USDC" ? balance : (assetBal.data ?? 0n);
    if (liquidity > have) throw new Error(asset === "USDC" ? "Not enough USDC in your wallet. Use the faucet first." : "Not enough EURC in your wallet. Circle's testnet faucet (faucet.circle.com) sends EURC to Stellar addresses.");
    const teller = f.teller.trim();
    if (teller && !/^G[A-Z2-7]{55}$/.test(teller)) throw new Error("The Teller key must be a G… address (the scoped teller key, not your wallet).");
    const before = (await chain.adCount());
    await submit(await writer().create_ad({
      merchant: address, side: 0, asset: token,
      rate_kobo: BigInt(Math.round(Number(f.rate) * 100)), min_amount: parseAsset(f.min), max_amount: parseAsset(f.max),
      recipient: {
        // The bank the merchant's own test alert came from (onboarding wizard).
        bank_id: profile.verified?.bank ?? "TESTBANK",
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
  }, `Ad live with ${asset} locked in the escrow`);

  return (
    <section className="rounded-3xl border bg-card/70 p-6">
      <p className="mb-1 flex items-center gap-2 font-semibold"><Plus className="size-4 text-verified" /> Create an ad</p>
      <p className="mb-5 text-xs text-muted-foreground">{ready ? <>Paid to <span className="font-mono">****{profile.last4}</span>, alerts to {profile.alertAddress}, {profile.verified?.bank === "GTBANK" ? "GTBank" : "TestBank"} alerts (from your setup check).</> : "Unlocks once your alert setup passes every check above."}</p>
      <div className={cn("grid gap-3", !ready && "pointer-events-none opacity-50")} aria-disabled={!ready}>
        <div className="flex items-center gap-2 text-sm" role="radiogroup" aria-label="Asset">
          {(["USDC", "EURC"] as const).map((x) => (
            <button key={x} type="button" role="radio" aria-checked={asset === x} onClick={() => setAsset(x)}
              className={cn("rounded-full border px-3 py-1 text-xs font-medium", asset === x ? "border-verified bg-verified/10 text-verified" : "text-muted-foreground")}>{x}</button>
          ))}
          <span className="ml-auto text-xs text-muted-foreground">Wallet: {asset === "USDC" ? formatAsset(balance) : assetBal.data === undefined ? "…" : formatAsset(assetBal.data)} {asset}</span>
        </div>
        <div className="grid grid-cols-3 gap-3">
          <F label={`Rate ₦/${asset}`} value={f.rate} onChange={set("rate")} mono />
          <F label={`Min ${asset}`} value={f.min} onChange={set("min")} mono />
          <F label={`Max ${asset}`} value={f.max} onChange={set("max")} mono />
        </div>
        <div className="grid grid-cols-2 gap-3">
          <F label={`${asset} to lock now`} value={f.liquidity} onChange={set("liquidity")} mono />
          <F label="Teller key (optional, G…)" value={f.teller} onChange={set("teller")} mono />
        </div>
        <Button size="lg" className="mt-1 gap-2" disabled={!ready || !!busy} onClick={create}>
          {busy === "Create ad" ? <Loader2 className="animate-spin" /> : <ShieldCheck />} Create ad and lock {asset}
        </Button>
        {f.rate && f.min && <p className="text-xs text-muted-foreground">A {f.min} {asset} trade asks the buyer for about {(() => {
          try {
            const kobo = nairaFor(parseAsset(f.min), BigInt(Math.round(Number(f.rate) * 100)));
            return `${formatNaira(kobo)} plus a unique ₦1–₦${maxUniqueOffset(kobo) / 100n}`;
          } catch { return "–"; }
        })()}.</p>}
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

function TellerSetup({ address, profile, adIds, busy, run, submit }: { address: string; profile: Profile; adIds: number[]; busy: string | null; run: Run; submit: Submit }) {
  const [where, setWhere] = useState<"cloud" | "local">("cloud");
  const env = [
    "# Run Teller on your own machine. It holds only the scoped teller key.",
    "stellar keys generate my-teller --network testnet --fund",
    "TELLER_SECRET=$(stellar keys secret my-teller) \\",
    `MERCHANT_ADDRESS=${address} \\`,
    `AD_IDS=${adIds.join(",") || "<your ad id>"} \\`,
    `ALERT_ADDRESS=${profile.alertAddress || "<your alert inbox>"} \\`,
    `TO_SALT=${profile.toSalt} NAME_SALT=${profile.nameSalt} BANK=${profile.verified?.bank ?? "TESTBANK"} \\`,
    "pnpm --filter @nofakealert/teller start",
  ].join("\n");
  return (
    <section className="rounded-3xl border bg-card/70 p-6">
      <p className="mb-1 flex items-center gap-2 font-semibold"><Bot className="size-4 text-verified" /> Auto-release with Teller</p>
      <p className="mb-4 text-xs text-muted-foreground">Teller watches your alert inbox, proves each alert and releases the matching deal. Its key goes on your ad; it can only send heartbeats and raise flags, never move funds.</p>
      <div className="mb-4 flex gap-1 rounded-full border p-1 text-xs" role="tablist" aria-label="Where Teller runs">
        {([["cloud", "Cloud (always on)"], ["local", "This computer"]] as const).map(([k, label]) => (
          <button key={k} type="button" role="tab" aria-selected={where === k} onClick={() => setWhere(k)}
            className={cn("flex-1 rounded-full px-3 py-1.5 font-medium", where === k ? "bg-verified/15 text-verified" : "text-muted-foreground")}>{label}</button>
        ))}
      </div>
      {where === "cloud" ? (
        <TellerCloud address={address} profile={profile} adIds={adIds} bank={profile.verified?.bank ?? "TESTBANK"} busy={busy} run={run} submit={submit} />
      ) : (
        <div className="relative overflow-hidden rounded-2xl bg-[oklch(0.11_0.01_170)]">
          <div className="absolute right-2 top-2"><CopyButton value={env} label="Teller command" className="size-7 border-white/10 bg-transparent" /></div>
          <pre tabIndex={0} role="region" aria-label="Teller settings" className="overflow-x-auto p-4 pr-12 font-mono text-[11px] leading-relaxed text-white/80"><Terminal className="mb-2 size-4 text-white/40" />{env}</pre>
        </div>
      )}
      <TellerPulse merchant={address} />
      <p className="mt-3 text-[11px] text-muted-foreground">Your salts are stored only in this browser. Back them up: without them a proof can&apos;t bind your inbox.</p>
    </section>
  );
}

/** Last on-chain heartbeat from this merchant's Teller: the default timer only runs while it's fresh. */
function TellerPulse({ merchant }: { merchant: string }) {
  const seen = useQuery({
    queryKey: ["teller-seen", merchant],
    queryFn: async () => { const at = Number(await chain.tellerLastSeen(merchant)); return at ? Math.floor((Date.now() / 1000 - at) / 60) : null; },
    refetchInterval: 60_000,
  });
  const mins = seen.data ?? null;
  const live = mins !== null && mins <= 15;
  return (
    <p className="mt-3 flex items-center gap-2 text-xs" data-testid="teller-pulse">
      <span className={cn("size-2 rounded-full", live ? "bg-verified animate-pulse" : "bg-muted-foreground/40")} />
      {seen.isLoading ? "Checking Teller heartbeat…" : mins === null ? "No Teller heartbeat on-chain yet: your deals run in Classic protection." : `Last Teller heartbeat ${mins < 1 ? "under a minute" : `${mins} min`} ago${live ? "" : " (stale: start Teller to keep auto-flag on)"}.`}
    </p>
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
