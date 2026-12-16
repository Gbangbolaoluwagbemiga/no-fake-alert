import { mkdtempSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { localDeskKeys } from "../src/local-keys";
import { loadEnv } from "../src/env";

describe("local desk keys (one-command run needs no secrets)", () => {
  const dir = () => mkdtempSync(join(tmpdir(), "nfa-keys-"));
  it("generates owner-only keys once and reuses them", () => {
    const f = join(dir(), "k/desk.json");
    const a = localDeskKeys(f);
    expect(a.created).toBe(true);
    expect(a.keys.DEMO_MERCHANT_SECRET).toMatch(/^S[A-Z2-7]{55}$/);
    expect(a.keys.TELLER_SECRET).not.toBe(a.keys.DEMO_MERCHANT_SECRET);
    expect(statSync(f).mode & 0o777).toBe(0o600);
    const b = localDeskKeys(f);
    expect(b.created).toBe(false);
    expect(b.keys).toEqual(a.keys);
  });
  it("refuses a corrupt key file instead of silently replacing the desk's keys", () => {
    const f = join(dir(), "bad.json");
    writeFileSync(f, JSON.stringify({ DEMO_MERCHANT_SECRET: "nope", TELLER_SECRET: "nope" }));
    expect(() => localDeskKeys(f)).toThrow(/not a valid key file/);
  });
  it("loadEnv fills both secrets from the file when neither is set, and never prints them", () => {
    const f = join(dir(), "desk.json");
    const logs: string[] = [];
    const orig = console.log;
    console.log = (s: string) => logs.push(s);
    try {
      const env = loadEnv({ LOCAL_KEYS_FILE: f });
      const saved = JSON.parse(readFileSync(f, "utf8"));
      expect(env.DEMO_MERCHANT_SECRET).toBe(saved.DEMO_MERCHANT_SECRET);
      expect(logs.join("\n")).not.toContain(saved.DEMO_MERCHANT_SECRET);
      expect(logs.join("\n")).not.toContain(saved.TELLER_SECRET);
    } finally {
      console.log = orig;
    }
  });
});
