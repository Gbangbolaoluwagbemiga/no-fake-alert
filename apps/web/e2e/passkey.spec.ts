import { expect, test } from "@playwright/test";
import { Contract, nativeToScVal, rpc, scValToNative, TransactionBuilder, Account } from "@stellar/stellar-sdk";
import { reader, TESTNET } from "@nofakealert/sdk";

/** USDC balance of any address (C-addresses included), read by simulation. */
async function usdcBalance(addr: string): Promise<bigint> {
  const server = new rpc.Server(TESTNET.rpcUrl);
  const tx = new TransactionBuilder(new Account("GAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAWHF", "0"), { fee: "100", networkPassphrase: TESTNET.networkPassphrase })
    .addOperation(new Contract(TESTNET.contracts.usdc).call("balance", nativeToScVal(addr, { type: "address" }))).setTimeout(30).build();
  const sim = await server.simulateTransaction(tx);
  if (!rpc.Api.isSimulationSuccess(sim) || !sim.result) return 0n;
  return BigInt(scValToNative(sim.result.retval));
}

test("passkey buyer: create a smart wallet, open a deal, pay with TestBank, receive USDC (fees sponsored)", async ({ page, context }) => {
  // A virtual platform authenticator stands in for Face ID / fingerprint.
  const cdp = await context.newCDPSession(page);
  await cdp.send("WebAuthn.enable");
  await cdp.send("WebAuthn.addVirtualAuthenticator", {
    options: { protocol: "ctap2", transport: "internal", hasResidentKey: true, hasUserVerification: true, isUserVerified: true, automaticPresenceSimulation: true },
  });

  await page.goto("/market");
  await page.getByRole("button", { name: "Sign in" }).click();
  await page.getByPlaceholder(/Ada/).fill("e2e passkey");
  await page.getByRole("button", { name: "Create a new wallet" }).click();
  await expect(page.getByText("Wallet created")).toBeVisible({ timeout: 120_000 });
  const address = (await page.getByTestId("wallet-button").first().textContent())?.trim();
  expect(address).toMatch(/^C/);

  await page.locator("text=NFA Demo Desk").locator("xpath=ancestor::div[contains(@class,'rounded-3xl')][1]").filter({ hasText: "/ USDC" }).getByRole("button", { name: "Buy" }).click();
  await page.getByLabel("You get").fill("3");
  await page.getByRole("button", { name: "Lock USDC and open deal" }).click();
  await page.waitForURL(/\/deal\/\d+/, { timeout: 120_000 });
  await expect(page.getByText("You're the buyer")).toBeVisible();

  await page.getByRole("button", { name: /Get ₦200,000 test naira/ }).click();
  await expect(page.getByTestId("testbank-balance")).toHaveText(/₦200,000/);
  await page.getByRole("button", { name: /^Send ₦/ }).click();
  await expect(page.getByTestId("testbank-balance")).not.toHaveText(/₦200,000\.00$/);
  await expect(page.getByText("Proof receipt")).toBeVisible({ timeout: 180_000 });

  const dealId = BigInt(/\/deal\/(\d+)/.exec(page.url())![1]!);
  const deal = await reader().deal(dealId);
  expect(deal.payer).toMatch(/^C/); // the passkey smart account
  expect(deal.state).toBe(3);
  expect(await usdcBalance(deal.payer)).toBe(30_000_000n); // 3 USDC, no trustline needed
});
