import AxeBuilder from "@axe-core/playwright";
import { expect, test } from "@playwright/test";

const PAGES = ["/", "/platforms", "/verify", "/market", "/proofs", "/banks", "/stats", "/developers", "/merchant", "/testbank", "/fund", "/disputes", "/arbiter", "/deal/0", "/offline"];
const SIZES = { phone: { width: 390, height: 844 }, tablet: { width: 820, height: 1180 }, laptop: { width: 1024, height: 768 }, desktop: { width: 1440, height: 900 } };

// Automated rules catch missing labels, weak contrast and broken structure. They can't judge
// whether a page makes sense, so a pass here isn't a full accessibility audit.
for (const [name, viewport] of Object.entries(SIZES)) for (const theme of name === "desktop" ? ["dark", "light"] : ["dark"]) {
  test(`no WCAG A or AA violations and no sideways scroll on ${name}, ${theme} theme`, async ({ browser }) => {
    const context = await browser.newContext({ viewport, reducedMotion: "reduce" });
    await context.addInitScript((t) => localStorage.setItem("theme", t), theme);
    const problems: string[] = [];
    const queue = [...PAGES];
    await Promise.all(Array.from({ length: 3 }, async () => {
      for (let path = queue.shift(); path; path = queue.shift()) {
        const page = await context.newPage();
        await page.goto(path);
        await page.waitForTimeout(3000); // chain data fills in after load
        await page.evaluate(async () => { // sections fade in as they scroll into view
          for (let y = 0; y < document.body.scrollHeight; y += 500) { window.scrollTo(0, y); await new Promise((ok) => setTimeout(ok, 60)); }
          await new Promise((ok) => setTimeout(ok, 2000));
        });
        const width = await page.evaluate(() => document.documentElement.scrollWidth);
        if (width > viewport.width) problems.push(`${path}: ${width}px wide on a ${viewport.width}px screen`);
        const { violations } = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"]).analyze();
        for (const v of violations) problems.push(`${path}: ${v.id} ×${v.nodes.length}, e.g. ${v.nodes[0]?.html.slice(0, 160)} [${v.nodes[0]?.any[0]?.message.slice(0, 140) ?? ""}]`);
        await page.close();
      }
    }));
    await context.close();
    expect(problems.sort()).toEqual([]);
  });
}
