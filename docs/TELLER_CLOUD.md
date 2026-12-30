# Deploy your own Teller (always on, in your cloud)

Teller is what releases a buyer's USDC the moment your bank's alert arrives. It has to be running
when the alert lands. On your own computer that means leaving the computer on; in the cloud it
runs all the time.

**Your own cloud account, not ours.** Teller reads your bank alert emails. If No Fake Alert hosted
one Teller for every merchant, every merchant's alerts (names, amounts, balances) would pass
through our server, which breaks the rule the product is built on: the email never reaches us
(threat T20). So each merchant deploys their own Teller to their own Render or Railway account.
Alerts go from your bank, to your inbox, to your Teller. Nothing about them reaches NFA's API
except the proof Teller submits on-chain, which reveals only the amount, time and hashes.

What you trust instead: your cloud provider (Render or Railway) runs the container that reads
your alerts. If you'd rather trust no one, run Teller on your own computer (the "This computer"
tab on the merchant dashboard, or `docker compose --profile merchant up teller`).

What a stolen Teller can do: nothing with your money. Its key is the scoped teller key, which can
only send heartbeats and raise flags (T32). Releases need a valid proof, which anyone may submit.

## Before you deploy (2 minutes, on the merchant dashboard)

1. **Pass the setup check** in the onboarding wizard with one of your own alerts (TestBank's, or a
   real GTBank credit alert). Your ad commits to that bank and that inbox.
2. **Create your ad.**
3. In **Auto-release with Teller → Cloud (always on)**:
   - **Generate a Teller key.** It is made in your browser and funded by testnet friendbot.
   - **Put it on your ad** (one passkey confirmation per ad: `set_teller_signer`).
   - **Copy the variables.** The secret appears there once and is kept only on that page.
4. **An app password for your alert inbox** (Gmail: Google Account → Security → 2-Step
   Verification → App passwords). Best on a mailbox that only receives bank alerts, fed by a
   forwarding rule; check that your bank's DKIM signature survives forwarding (docs/BANKS.md).

| Variable | What it is |
|---|---|
| `TELLER_SECRET` | The scoped teller key (S…). Never your wallet key |
| `MERCHANT_ADDRESS`, `AD_IDS` | Your wallet address and the ads Teller serves |
| `BANK` | `TESTBANK` or `GTBANK`: the bank your ad commits to |
| `ALERT_ADDRESS`, `TO_SALT`, `NAME_SALT` | Your alert inbox and the salts your ad's hashes were made with |
| `TELLER_LINK_TOKEN` | Random; opens `/telegram-link?token=…` on your Teller |
| `IMAP_HOST`, `IMAP_USER`, `IMAP_PASS`, `IMAP_FROM` | Your alert inbox, and the bank's sender address Teller asks for |

Teller uses NFA's shared Telegram bot by default (`NFA_API_URL` is set in the image). The Gmail
API instead of IMAP, WhatsApp and the rest are in [apps/teller/.env.example](../apps/teller/.env.example).

## Render (one click)

[Deploy to Render](https://render.com/deploy?repo=https://github.com/Gbangbolaoluwagbemiga/no-fake-alert)
reads [render.yaml](../render.yaml): one Docker web service, `nfa-teller`, on the Starter plan (a
free instance sleeps after 15 idle minutes and would miss alerts). Render asks for each variable;
paste the values from the dashboard. The first build compiles the circuits and takes several
minutes.

## Railway

1. Railway → **New project → Deploy from GitHub repo** → this repository (or your fork).
2. The new service → **Settings → Config-as-code → File path**: `apps/teller/railway.json`
   (Dockerfile build, health check on `/healthz`).
3. **Variables → Raw Editor**: paste the whole block from the dashboard. Deploy.
4. **Settings → Networking → Generate domain**, so you can open `/healthz` and `/telegram-link`.

## Any other Docker host

```sh
docker build -f apps/teller/Dockerfile -t nfa-teller .
docker run -d --restart unless-stopped --env-file .env.teller -p 8788:8788 nfa-teller
```

## Check it's working

- `https://<your-teller>/healthz` answers `{"ok":true,"teller":"G…","merchant":"G…",…}`.
- The merchant dashboard shows **Last Teller heartbeat … ago** within about 10 minutes. While the
  heartbeat is fresh, your deals run in Teller protection mode: Teller auto-flags a debit claim
  with no matching credit (T25).
- **Telegram:** open `https://<your-teller>/telegram-link?token=<TELLER_LINK_TOKEN>` in a browser.
  It forwards you to @noFakeAlertBot; tap **Start**. Without the right token the endpoint answers
  404. The link only routes Teller's messages to your chat; it gives no control over funds.

## Keep unfinished alerts across redeploys

Teller writes each alert to a folder (`QUEUE_DIR`) before it accepts it, and deletes it once it's finished. After a crash or restart it carries on with whatever is there. That only works if the folder itself survives.

| What happens | No permanent disk | With one |
|---|---|---|
| Teller's process stops and restarts in the same container | Kept | Kept |
| The container is replaced (every redeploy) | **Unfinished alerts sent over HTTP are lost.** Mailbox alerts (IMAP, Gmail) are read again from the last 1 to 2 days | Kept |

**What it needs:**
- one small volume, for example mounted at `/data`, and `QUEUE_DIR=/data/queue`;
- one running copy of Teller: Railway doesn't allow replicas on a service with a volume, and its redeploys then have a short gap;
- care with the volume: it holds bank alert emails until they're finished, and failed ones until you clear them.

**What it costs on Railway** (its [published prices](https://docs.railway.com/reference/pricing/plans), read on 2026-12-30): $0.15 per GB per month, billed for the space used. An alert is at most 256 KiB, so the queue should stay far below 1 GB, which would be under $0.15 a month on top of your plan. The Free and Trial plans allow 0.5 GB. Other hosts have their own prices.

**The hosted NFA Cloud Desk doesn't have a volume yet** (checked 2026-12-30), so an unfinished TestBank alert there is lost on a redeploy.

**Tested on 2026-12-30** with the real image in local Docker, not on Railway. A TestBank alert was sent while the container had no network, then the container was destroyed and a new one started:
- with a volume, the new container logged `resuming unfinished alerts`, processed the alert (held: no order was waiting for it) and emptied the queue;
- without one, the alert was gone.

A payment release after a restart was tested separately, by killing Teller as a local process (D-053).

## The HTTP inbox (TestBank, your own tooling)

A cloud Teller normally reads your bank alerts over IMAP. It also takes an alert over HTTP:

```sh
curl -X POST "https://<your-teller>/inbox" -H "Authorization: Bearer $TELLER_LINK_TOKEN" \
  -H "content-type: message/rfc822" --data-binary @alert.eml   # → 202 {"jobId":"…"}
curl "https://<your-teller>/jobs?deal=<deal id>" -H "Authorization: Bearer $TELLER_LINK_TOKEN"
```

The token only gets an email into the same pipeline as IMAP: the DKIM signature, the on-chain
registry, the recipient binding and the proof still decide everything, so a forged email posted
here is rejected like any other. Without the exact token both endpoints answer 404; bodies over
256 KiB are refused. This is how TestBank reaches the hosted cloud desk below.

Tested: the image builds from a clean checkout and boots with `/healthz` answering, the link
endpoint refuses requests without the token and passes them with it (`apps/teller/test/link-access.test.ts`),
and the merchant browser test sets a dashboard-made key on a real testnet ad (`e2e/merchant.spec.ts`).
**Deployed and tested on Railway (2026-12-23): the "NFA Cloud Desk".** A second demo merchant (ad 11; ad 0 since escrow v0.6.0, and still ad 0 on v0.7.0)
whose Teller is its own Railway service, built from `apps/teller/Dockerfile` with
`RAILWAY_DOCKERFILE_PATH=apps/teller/Dockerfile` and the variables above, exactly as a merchant would
deploy theirs. The API holds none of its keys: a TestBank payment on ad 11 is delivered to the
Teller's HTTP inbox, and the deal page reads the job steps back from `/jobs`. Setup script:
`pnpm --filter @nofakealert/scripts cloud-desk` (D-040). First release by it: deal 37,
[`d3256517…077a`](https://stellar.expert/explorer/testnet/tx/d3256517e98a472e6b101f9bad285b04494b7501cbedf8e1390c40f8dd05077a)
(`e2e/deal.spec.ts` "cloud desk", on production). Not tested: the Render button, which
needs a Render account.
