"use client";

import { useState } from "react";
import { Cloud, KeyRound, Loader2, Rocket, ShieldCheck } from "lucide-react";
import { Keypair } from "@stellar/stellar-sdk";
import { Button } from "@/components/ui/button";
import { CopyButton } from "@/components/app/copy";
import { writer } from "@/lib/actions";
import type { LiveBankId } from "@/lib/onboarding";
import type { useWallet } from "@/lib/wallet";

/** The repository Render's deploy button reads (render.yaml at its root). */
export const REPO_URL = "https://github.com/Gbangbolaoluwagbemiga/no-fake-alert";
export const RENDER_DEPLOY_URL = `https://render.com/deploy?repo=${REPO_URL}`;
const CLOUD_DOC = `${REPO_URL}/blob/main/docs/TELLER_CLOUD.md`;

/** The address each live bank sends its alerts from: Teller's IMAP search asks only for these. */
const SENDER: Record<LiveBankId, string> = { TESTBANK: "alerts@testbank.nfa", GTBANK: "GeNS@gtbank.com" };

type Run = (label: string, fn: () => Promise<unknown>, ok: string) => Promise<void>;
type Submit = ReturnType<typeof useWallet>["submit"];

/**
 * "Deploy your own Teller": the merchant runs Teller, always on, in their own cloud account
 * (Render or Railway). Their alert emails go from the bank to their mailbox to their Teller and
 * never reach NFA's servers. This panel makes the scoped key in this browser, puts its public
 * half on the merchant's ads, and fills in every variable the deploy form asks for.
 *
 * The secret is held in this component only and shown once: it is the scoped teller key, which
 * can heartbeat and flag but never move funds (T32).
 */
export function TellerCloud({ address, profile, adIds, bank, busy, run, submit }: {
  address: string;
  profile: { alertAddress: string; toSalt: string; nameSalt: string };
  adIds: number[];
  bank: LiveBankId;
  busy: string | null;
  run: Run;
  submit: Submit;
}) {
  const [key, setKey] = useState<{ secret: string; pub: string; funded: boolean } | null>(null);
  const [linkToken] = useState(() => {
    const b = new Uint8Array(24);
    crypto.getRandomValues(b);
    return Array.from(b, (x) => x.toString(16).padStart(2, "0")).join("");
  });
  const [making, setMaking] = useState(false);
  const [onAds, setOnAds] = useState(false);

  const makeKey = async () => {
    setMaking(true);
    try {
      const kp = Keypair.random();
      // Testnet only: friendbot pays the XLM Teller spends on heartbeats and flags.
      const funded = await fetch(`https://friendbot.stellar.org/?addr=${kp.publicKey()}`).then((r) => r.ok, () => false);
      setKey({ secret: kp.secret(), pub: kp.publicKey(), funded });
      setOnAds(false);
    } finally { setMaking(false); }
  };

  const putOnAds = () => key && run("Set the Teller key on your ads", async () => {
    for (const id of adIds) await submit(await writer().set_teller_signer({ ad_id: id, teller_signer: key.pub }));
    setOnAds(true);
  }, `Teller key set on ${adIds.length === 1 ? "your ad" : `${adIds.length} ads`}`);

  const vars = [
    `TELLER_SECRET=${key?.secret ?? "<generate the key above>"}`,
    `MERCHANT_ADDRESS=${address}`,
    `AD_IDS=${adIds.join(",") || "<create an ad first>"}`,
    `BANK=${bank}`,
    `ALERT_ADDRESS=${profile.alertAddress || "<your alert inbox>"}`,
    `TO_SALT=${profile.toSalt}`,
    `NAME_SALT=${profile.nameSalt}`,
    `TELLER_LINK_TOKEN=${linkToken}`,
    "IMAP_HOST=imap.gmail.com",
    `IMAP_USER=${profile.alertAddress || "<your alert inbox>"}`,
    "IMAP_PASS=<an app password for that inbox>",
    `IMAP_FROM=${SENDER[bank]}`,
  ].join("\n");

  return (
    <div className="space-y-4" data-testid="teller-cloud">
      <p className="text-xs text-muted-foreground">
        <Cloud className="mr-1 inline size-3.5 text-verified" />
        Always on, without leaving a computer running: Teller runs in <span className="font-medium text-foreground">your own</span> Render or Railway account and reads your alerts over IMAP. They go from your bank to your inbox to your Teller, never through No Fake Alert&apos;s servers.
      </p>

      <ol className="space-y-4 text-sm">
        <li>
          <p className="mb-2 font-medium">1 · A Teller key, made in this browser</p>
          {key ? (
            <div className="space-y-2 rounded-2xl border p-3 text-xs">
              <p>Public key: <span className="break-all font-mono">{key.pub}</span> {key.funded ? <span className="text-verified">(funded on testnet)</span> : <span className="text-naira">(friendbot didn&apos;t answer: fund it at lab.stellar.org)</span>}</p>
              <p className="text-muted-foreground">The secret is in the variables below, shown once and kept only on this page. It can send heartbeats and raise flags, never move funds.</p>
              {adIds.length > 0 && (
                <Button size="sm" variant="outline" className="gap-1.5" disabled={!!busy || onAds} onClick={() => void putOnAds()}>
                  <ShieldCheck className="size-4" /> {onAds ? "Set on your ads" : `Put it on ${adIds.length === 1 ? "your ad" : `your ${adIds.length} ads`}`}
                </Button>
              )}
            </div>
          ) : (
            <Button size="sm" variant="outline" className="gap-1.5" disabled={making} onClick={() => void makeKey()}>
              {making ? <Loader2 className="size-4 animate-spin" /> : <KeyRound className="size-4" />} Generate a Teller key
            </Button>
          )}
        </li>
        <li>
          <p className="mb-2 font-medium">2 · Your variables</p>
          <div className="relative overflow-hidden rounded-2xl bg-[oklch(0.11_0.01_170)]">
            <div className="absolute right-2 top-2"><CopyButton value={vars} label="Teller variables" className="size-7 border-white/10 bg-transparent" /></div>
            <pre tabIndex={0} role="region" aria-label="Teller settings" className="overflow-x-auto p-4 pr-12 font-mono text-[11px] leading-relaxed text-white/80">{vars}</pre>
          </div>
          <p className="mt-1.5 text-[11px] text-muted-foreground">IMAP_PASS: in Gmail, Google Account → Security → App passwords. Best on an inbox that only receives bank alerts (a forwarding rule).</p>
        </li>
        <li>
          <p className="mb-2 font-medium">3 · Deploy it</p>
          <div className="flex flex-wrap gap-2">
            <Button asChild size="sm" className="gap-1.5"><a href={RENDER_DEPLOY_URL} target="_blank" rel="noreferrer"><Rocket className="size-4" /> Deploy to Render</a></Button>
            <Button asChild size="sm" variant="outline"><a href={`${CLOUD_DOC}#railway`} target="_blank" rel="noreferrer">Deploy on Railway</a></Button>
          </div>
          <p className="mt-1.5 text-[11px] text-muted-foreground">Render asks for each variable above; on Railway, paste the whole block into Variables → Raw Editor. Then open <span className="font-mono">https://&lt;your-teller&gt;/telegram-link?token=…</span> (your TELLER_LINK_TOKEN) to get its alerts in Telegram. Your heartbeat shows below once it&apos;s running.</p>
        </li>
      </ol>
    </div>
  );
}
