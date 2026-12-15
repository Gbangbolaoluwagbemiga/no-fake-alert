import { expect, test } from "@playwright/test";

test.describe("TestBank and the in-browser prover", () => {
  test("T1/T3: a forged TestBank alert fails the DKIM check in the browser", async ({ page }) => {
    await page.goto("/testbank");
    await page.getByRole("switch").click();
    await page.getByRole("button", { name: "Send alert" }).click();
    await expect(page.getByText("FORGED: DKIM signature broken")).toBeVisible();
  });

  test("T20: proves a genuine alert in the browser, no request carries the email, and nfa_verifier accepts the proof", async ({ page }) => {
    const bodies: string[] = [];
    await page.goto("/testbank");
    await page.getByRole("button", { name: "Send alert" }).click();
    await expect(page.getByText("DKIM signature valid")).toBeVisible();
    expect(await page.evaluate(() => self.crossOriginIsolated)).toBe(true);

    page.on("request", (r) => bodies.push(`${r.url()}\n${r.postData() ?? ""}`));
    await page.getByRole("button", { name: "Generate proof" }).click();
    await expect(page.getByText("Public outputs")).toBeVisible({ timeout: 200_000 });
    // Nothing that left the page while proving contains the alert's private content.
    for (const b of bodies) {
      expect(b).not.toContain("ADA OKAFOR");
      expect(b).not.toContain("DKIM-Signature");
      expect(b).not.toContain("merchant@example.com");
    }
    await expect(page.getByText("NFA-7F3K2Q").last()).toBeVisible();

    await page.getByRole("button", { name: /Check this proof/ }).click();
    await expect(page.getByText(/nfa_verifier accepted it: TESTBANK credit of ₦50,013\.00/)).toBeVisible({ timeout: 60_000 });
  });
});
