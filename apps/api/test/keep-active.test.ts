import { describe, expect, it } from "vitest";
import { keepActive } from "../src/keep-active";

const setup = (active: Record<number, boolean>, isActive = async (id: number) => active[id]!) => {
  const opened: number[] = [];
  const k = keepActive({ adIds: () => [...Object.keys(active).map(Number), null], isActive, activate: async (id) => { opened.push(id); active[id] = true; }, log: () => {} });
  return { k, opened };
};

describe("keepActive: a deploy's old server can't leave the desk closed", () => {
  it("reopens only the ads that were paused", async () => {
    const { k, opened } = setup({ 2: false, 3: true, 4: false });
    await k.check();
    await k.check();
    expect(opened).toEqual([2, 4]);
  });
  it("never reopens an ad once this server is stopping, even mid-check", async () => {
    let answer!: (v: boolean) => void;
    const { k, opened } = setup({ 2: false }, () => new Promise<boolean>((r) => { answer = r; }));
    const check = k.check();
    const stopped = k.stop();
    answer(false);
    await Promise.all([check, stopped]);
    await k.check();
    expect(opened).toEqual([]);
  });
  it("goes on to the next ad when one lookup fails", async () => {
    const { k, opened } = setup({ 2: false, 4: false }, async (id) => { if (id === 2) throw new Error("rpc"); return false; });
    await k.check();
    expect(opened).toEqual([4]);
  });
});
