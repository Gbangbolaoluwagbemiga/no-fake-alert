import { expect, test } from "@playwright/test";
import { Asset, BASE_FEE, Horizon, Keypair, Operation, TransactionBuilder } from "@stellar/stellar-sdk";
import { basicNodeSigner } from "@stellar/stellar-sdk/contract";
import { clients, reader, TESTNET } from "@nofakealert/sdk";

const API = process.env.E2E_API_URL ?? "https://api-production-01a06e64.up.railway.app";
const USDC = new Asset("USDC", "GBBD47IF6LWK7P7MDEVSCWR7DPUWV3NY3DTQEVFL4NAT4AQH3ZLLFLA5");

/** Test setup talks to public testnet services (friendbot, Horizon), which drop the odd request under load. */
async function retry<T>(fn: () => Promise<T>, tries = 4): Promise<T> {
  for (let i = 1; ; i++) {
    try { return await fn(); } catch (e) { if (i >= tries) throw e; await new Promise((r) => setTimeout(r, 2_000 * i)); }
  }
}

/** A throwaway testnet buyer: created by friendbot, given a USDC trustline. Its key lives only in this process. */
async function freshBuyer() {
  const kp = Keypair.random();
  const r = await retry(() => fetch(`https://friendbot.stellar.org/?addr=${kp.publicKey()}`));
  expect(r.ok).toBe(true);
  const horizon = new Horizon.Server(TESTNET.horizonUrl);
  const acct = await retry(() => horizon.loadAccount(kp.publicKey()));
  const tx = new TransactionBuilder(acct, { fee: BASE_FEE, networkPassphrase: TESTNET.networkPassphrase }).addOperation(Operation.changeTrust({ asset: USDC })).setTimeout(60).build();
  tx.sign(kp);
  await retry(() => horizon.submitTransaction(tx));
  return kp;
}

/**
 * Two buyers can take ads in the same ledger (other tests run beside this one). The second
 * transaction then fails safely and the buyer tries again, as they would in the app.
 */
async function takeAd(take: () => Promise<{ signAndSend(): Promise<{ getTransactionResponse?: { status: string } }> }>) {
  for (let i = 1; ; i++) {
    const sent = await (await take()).signAndSend();
    if (sent.getTransactionResponse?.status === "SUCCESS") return;
    if (i >= 3) throw new Error(`take_ad failed ${i} times: ${sent.getTransactionResponse?.status}`);
  }
}

/** The buyer's new deal. Public RPC is several servers, and one can lag a ledger behind the one that took the transaction. */
async function dealOf(payer: string, before: number): Promise<number> {
  let id = -1;
  await expect.poll(async () => {
    for (let i = Number(await reader().dealCount()) - 1; i >= before; i--) if ((await reader().deal(i)).payer === payer) return (id = i);
    return -1;
  }, { timeout: 30_000 }).toBeGreaterThanOrEqual(0);
  return id;
}

test("full buy flow on testnet: take the demo desk's ad, a forged alert is blocked, the real alert releases USDC", async ({ page }) => {
  const desk = (await (await fetch(`${API}/desk`)).json()) as { adId: number; ready: boolean };
  expect(desk.ready).toBe(true);

  const buyer = await freshBuyer();
  const { escrow } = clients(TESTNET, { publicKey: buyer.publicKey(), ...basicNodeSigner(buyer, TESTNET.networkPassphrase) });
  const before = Number(await reader().dealCount());
  await takeAd(() => escrow.take_ad({ ad_id: desk.adId, taker: buyer.publicKey(), amount: 20_000_000n, recipient: undefined }));
  const dealId = await dealOf(buyer.publicKey(), before);

  await page.goto(`/deal/${dealId}`);
  await expect(page.getByText("Waiting for payment")).toBeVisible();
  await expect(page.getByText("NFA DEMO DESK")).toBeVisible();

  await page.getByRole("button", { name: "Try a fake alert" }).click();
  await expect(page.getByText("Fake alert blocked")).toBeVisible({ timeout: 60_000 });

  await page.getByRole("button", { name: /Get ₦200,000 test naira/ }).click();
  await expect(page.getByTestId("testbank-balance")).toHaveText(/₦200,000/);
  await page.getByRole("button", { name: /^Send ₦/ }).click();
  await expect(page.getByTestId("testbank-balance")).not.toHaveText(/₦200,000\.00$/);
  await expect(page.getByText("Proof receipt")).toBeVisible({ timeout: 180_000 });
  await expect(page.getByText("Released").first()).toBeVisible();
  const d = await reader().deal(dealId);
  expect(d.state).toBe(3);

  await page.getByRole("link", { name: "Proof receipt" }).click();
  await expect(page.getByText("VERIFIED")).toBeVisible();
  await expect(page.getByText("₦", { exact: false }).first()).toBeVisible();
});

test("cloud desk: the alert goes to a Teller running as its own service, which proves it and releases", async ({ page }) => {
  const desk = (await (await fetch(`${API}/desk`)).json()) as { cloud: { adId: number } | null };
  test.skip(!desk.cloud, "this API has no cloud desk configured");
  const health = (await (await fetch(`${API}/desk/cloud`)).json()) as { online: boolean };
  expect(health.online).toBe(true);

  const buyer = await freshBuyer();
  const { escrow } = clients(TESTNET, { publicKey: buyer.publicKey(), ...basicNodeSigner(buyer, TESTNET.networkPassphrase) });
  const before = Number(await reader().dealCount());
  await takeAd(() => escrow.take_ad({ ad_id: desk.cloud!.adId, taker: buyer.publicKey(), amount: 2_000_000n, recipient: undefined }));
  const dealId = await dealOf(buyer.publicKey(), before);

  await page.goto(`/deal/${dealId}`);
  await expect(page.getByText("Waiting for payment")).toBeVisible();
  await expect(page.getByText(/Teller runs as its own cloud service/)).toBeVisible();

  await page.getByRole("button", { name: "Try a fake alert" }).click();
  await expect(page.getByText("Fake alert blocked")).toBeVisible({ timeout: 90_000 });

  await page.getByRole("button", { name: /Get ₦200,000 test naira/ }).click();
  await expect(page.getByTestId("testbank-balance")).toHaveText(/₦200,000/);
  await page.getByRole("button", { name: /^Send ₦/ }).click();
  await expect(page.getByTestId("testbank-balance")).not.toHaveText(/₦200,000\.00$/);
  await expect(page.getByText("Proof receipt")).toBeVisible({ timeout: 240_000 });
  expect((await reader().deal(dealId)).state).toBe(3);
});

test("@mobile landing and market render on a phone", async ({ page }) => {
  await page.goto("/");
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Make bank transfers provable.");
  await page.goto("/market");
  await expect(page.getByText("NFA Demo Desk").first()).toBeVisible({ timeout: 30_000 });
  // The desk stakes at least 20 USDC of bond reserve: the on-chain tier (ad_tier) shows as "Verified".
  await expect(page.getByTestId("tier-badge").first()).toContainText("Verified", { timeout: 30_000 });
});
