import { existsSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { watchInbox } from "../src/inbox";

describe("watched-folder inbox", () => {
  it("hands each .eml over once, moves it to processed/, ignores other files", async () => {
    const dir = mkdtempSync(join(tmpdir(), "nfa-inbox-"));
    writeFileSync(join(dir, "early.eml"), "A");
    writeFileSync(join(dir, "notes.txt"), "x");
    const got: string[] = [];
    const w = watchInbox(dir, (eml, f) => got.push(`${f}:${eml}`));
    writeFileSync(join(dir, "late.eml"), "B");
    w.pick();
    w.pick();
    w.close();
    expect(got.sort()).toEqual(["early.eml:A", "late.eml:B"]);
    expect(existsSync(join(dir, "processed/early.eml"))).toBe(true);
    expect(existsSync(join(dir, "notes.txt"))).toBe(true);
  });
});
