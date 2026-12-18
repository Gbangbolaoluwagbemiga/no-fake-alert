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
