// Peak memory while proving in the browser: proves a TestBank alert on /testbank in headless
// Chromium and samples the RSS of every Chromium process every 250 ms (macOS/Linux `ps`).
//   node scripts/bench-memory.mjs [base url]   (default: the production app)
import { chromium } from "@playwright/test";
import { execFileSync } from "node:child_process";
const server = await chromium.launchServer();
const root = server.process().pid;
const browser = await chromium.connect(server.wsEndpoint());
const tree = () => {
  const rows = execFileSync("ps", ["-axo", "pid=,ppid=,rss=,command="]).toString().trim().split("\n").map((l) => { const m = l.trim().match(/^(\d+)\s+(\d+)\s+(\d+)\s+(.*)$/); return m ? [m[1], m[2], m[3], m[4]] : ["", "", "0", ""]; });
  const kids = new Map(); for (const [pid, ppid] of rows) kids.set(ppid, [...(kids.get(ppid) ?? []), pid]);
  const all = new Set(); const st = [String(root)]; while (st.length) { const p = st.pop(); if (all.has(p)) continue; all.add(p); st.push(...(kids.get(p) ?? [])); }
  let total = 0, max = 0; for (const [pid, , rss, cmd] of rows) if (all.has(pid)) { total += +rss; if (cmd.includes("--type=renderer")) max = Math.max(max, +rss); }
  return { total, renderer: max };
};
const page = await (await browser.newContext()).newPage();
await page.goto(`${process.argv[2] ?? "https://no-fake-alert.vercel.app"}/testbank`);
await page.getByRole("button", { name: "Send alert" }).click();
await page.getByText("DKIM signature valid").waitFor({ timeout: 60000 });
const base = tree(); let peak = { ...base };
const t = setInterval(() => { const s = tree(); peak.total = Math.max(peak.total, s.total); peak.renderer = Math.max(peak.renderer, s.renderer); }, 250);
const t0 = Date.now();
await page.getByRole("button", { name: "Generate proof" }).click();
await page.getByText("Public outputs").waitFor({ timeout: 200000 });
clearInterval(t);
const mb = (k) => (k / 1024).toFixed(0);
console.log(JSON.stringify({ seconds: (Date.now() - t0) / 1000, idleTotalMB: mb(base.total), peakTotalMB: mb(peak.total), idleRendererMB: mb(base.renderer), peakRendererMB: mb(peak.renderer), isolated: await page.evaluate(() => crossOriginIsolated), threads: await page.evaluate(() => navigator.hardwareConcurrency) }));
await browser.close();
await server.close();
