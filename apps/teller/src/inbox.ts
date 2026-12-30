import { mkdirSync, readdirSync, readFileSync, renameSync, watch, type FSWatcher } from "node:fs";
import { join } from "node:path";

/**
 * Inbox source 4 (CLAUDE.md 4.4): a watched local folder of .eml files. A mail rule, a
 * forwarding script or the TestBank CLI drops alerts in; each file is handed to `submit`
 * once, then moved to processed/. Retries and restarts are Teller's job (src/spool.ts).
 * Privacy: the email stays on this machine; only the proof leaves it.
 */
export function watchInbox(dir: string, submit: (eml: string, file: string) => void): { close(): void; pick(): void } {
  const done = join(dir, "processed");
  mkdirSync(done, { recursive: true });
  const seen = new Set<string>();
  const pick = () => {
    for (const f of readdirSync(dir)) {
      if (!f.endsWith(".eml") || seen.has(f)) continue;
      seen.add(f);
      const path = join(dir, f);
      let eml: string;
      try {
        eml = readFileSync(path, "utf8");
      } catch {
        seen.delete(f); // still being written; the next event retries
        continue;
      }
      submit(eml, f);
      // Moved only once Teller has it (and has saved it), so a crash here repeats an alert and never loses one.
      try { renameSync(path, join(done, f)); } catch { /* it stays in the folder; `seen` stops a second hand-over */ }
    }
  };
  pick();
  let w: FSWatcher | null = watch(dir, () => pick());
  // Some filesystems (docker bind mounts on macOS) drop events, so also poll.
  const t = setInterval(pick, 3000);
  return { pick, close: () => { w?.close(); w = null; clearInterval(t); } };
}
