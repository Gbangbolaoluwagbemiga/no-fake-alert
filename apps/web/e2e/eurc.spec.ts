import { expect, test } from "@playwright/test";
import { Asset, BASE_FEE, Horizon, Keypair, Operation, TransactionBuilder } from "@stellar/stellar-sdk";
import { basicNodeSigner } from "@stellar/stellar-sdk/contract";
import { clients, reader, TESTNET } from "@nofakealert/sdk";

const API = process.env.E2E_API_URL ?? "https://api-production-01a06e64.up.railway.app";
/** Circle's testnet EURC. */
const EURC = new Asset("EURC", "GB3Q6QDZYTHWT7E5PVS3W7FUT5GVAFC5KSZFFLPU25GO7VTC3NM2ZTVO");

test("EURC on testnet: take the desk's EURC ad, a forged alert is blocked, the real alert releases EURC", async ({ page }) => {
  const { desk } = (await (await fetch(`${API}/healthz`)).json()) as { desk: { eurcAdId: number | null } };
  test.skip(desk.eurcAdId === null, "the desk holds no EURC (Circle's faucet is a web form)");
  const ad = await reader().ad(desk.eurcAdId!);
  test.skip(ad.liquidity < 10_000_000n, "the desk's EURC ad is empty; send testnet EURC from faucet.circle.com to the desk");

  const buyer = Keypair.random();
  expect((await fetch(`https://friendbot.stellar.org/?addr=${buyer.publicKey()}`)).ok).toBe(true);
  const horizon = new Horizon.Server(TESTNET.horizonUrl);
  const trust = new TransactionBuilder(await horizon.loadAccount(buyer.publicKey()), { fee: BASE_FEE, networkPassphrase: TESTNET.networkPassphrase })
    .addOperation(Operation.changeTrust({ asset: EURC })).setTimeout(60).build();
  trust.sign(buyer);
  await horizon.submitTransaction(trust);

  const { escrow } = clients(TESTNET, { publicKey: buyer.publicKey(), ...basicNodeSigner(buyer, TESTNET.networkPassphrase) });
  const before = Number(await reader().dealCount());
  await (await escrow.take_ad({ ad_id: desk.eurcAdId!, taker: buyer.publicKey(), amount: 10_000_000n, recipient: undefined })).signAndSend();
  let dealId = -1;
  for (let i = Number(await reader().dealCount()) - 1; i >= before; i--) if ((await reader().deal(i)).payer === buyer.publicKey()) { dealId = i; break; }
  expect(dealId).toBeGreaterThanOrEqual(0);

  await page.goto(`/deal/${dealId}`);
  await expect(page.getByText("Waiting for payment")).toBeVisible();

  await page.getByRole("button", { name: "Try a fake alert" }).click();
  await expect(page.getByText("Fake alert blocked")).toBeVisible({ timeout: 60_000 });
  await page.getByRole("button", { name: /Get ₦200,000 test naira/ }).click();
  await expect(page.getByTestId("testbank-balance")).toHaveText(/₦200,000/);
  await page.getByRole("button", { name: /^Send ₦/ }).click();
  await expect(page.getByText("Proof receipt")).toBeVisible({ timeout: 180_000 });
  expect((await reader().deal(dealId)).state).toBe(3);
  const paid = (await horizon.loadAccount(buyer.publicKey())).balances.find((b) => "asset_code" in b && b.asset_code === "EURC");
  expect(paid?.balance).toBe("1.0000000");

  // EURC can't be bought on testnet, so give it back: each run would otherwise use up the desk's stock.
  const giveBack = new TransactionBuilder(await horizon.loadAccount(buyer.publicKey()), { fee: BASE_FEE, networkPassphrase: TESTNET.networkPassphrase })
    .addOperation(Operation.payment({ destination: ad.merchant, asset: EURC, amount: "1" })).setTimeout(60).build();
  giveBack.sign(buyer);
  await horizon.submitTransaction(giveBack);
});
