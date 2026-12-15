import { chromium } from "@playwright/test";
const [,, url, out, w = "1440", h = "900", full = "0", wait = "4500"] = process.argv;
const b = await chromium.launch();
const p = await b.newPage({ viewport: { width: +w, height: +h }, deviceScaleFactor: 1 });
const errs = [];
p.on("pageerror", (e) => errs.push(e.message));
p.on("console", (m) => m.type() === "error" && errs.push(m.text()));
await p.goto(url, { waitUntil: "networkidle" });
await p.waitForTimeout(+wait);
if (full === "1") { for (let y = 0; y < 9000; y += 500) { await p.mouse.wheel(0, 500); await p.waitForTimeout(250); } await p.waitForTimeout(1200); }
await p.screenshot({ path: out, fullPage: full === "1" });
console.log(JSON.stringify(errs.slice(0, 8)));
await b.close();
