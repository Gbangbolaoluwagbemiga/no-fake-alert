import { readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, test } from "@playwright/test";

/** skill.md and llms.txt are how agents discover NFA: they must be served and name the live contracts. */
test("agent discovery: /skill.md and /llms.txt are served and cite the deployed contracts", async ({ request }) => {
  const deployed = JSON.parse(readFileSync(join(__dirname, "../../../deployments/testnet.json"), "utf8")) as Record<string, unknown>;
  const skill = await request.get("/skill.md");
  expect(skill.ok()).toBe(true);
  const text = await skill.text();
  expect(text).toMatch(/^---\nname: no-fake-alert\ndescription: /);
  for (const k of ["escrow", "verifier", "registry", "arbitration", "match_fund"]) expect(text).toContain(deployed[k] as string);
  // Every contract ID it cites is one we deployed (no stale IDs).
  const cited = text.match(/\bC[A-Z2-7]{55}\b/g) ?? [];
  expect(cited.length).toBeGreaterThan(0);
  for (const id of cited) expect(Object.values(deployed)).toContain(id);
  for (const tool of ["order_status", "check_receipt", "open_order", "list_ads", "deal_status", "merchant_summary", "open_deal", "submit_proof", "raise_dispute"]) expect(text).toContain(tool);

  const llms = await request.get("/llms.txt");
  expect(llms.ok()).toBe(true);
  expect(await llms.text()).toContain("/skill.md");
});

test("developers: 'Use it from Claude' gives the MCP config and example asks @mobile", async ({ page }) => {
  await page.goto("/developers");
  const s = page.getByTestId("mcp-claude");
  await expect(s.getByRole("heading", { name: "Use it from Claude" })).toBeVisible();
  await expect(s).toContainText('"@nofakealert/mcp"');
  for (const tool of ["order_status", "check_receipt", "list_ads"]) await expect(s).toContainText(tool);
  await expect(s).toContainText("NFA_MCP_WRITE=1");
  // Code samples scroll inside their own box; the page itself never scrolls sideways (mobile too).
  expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(0);
});
