import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, readdirSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";

export interface SpoolEntry<H = unknown> {
  eml: string;
  /** Attempts started so far, counted before each one so an alert that crashes Teller can't loop forever. */
  attempts: number;
  receivedAt: number;
  hint?: H;
}

/** What Teller needs to survive a restart without losing an alert. */
export interface Spool<H = unknown> {
  /** Saves (or updates) an alert that still has work to do. */
  save(key: string, e: SpoolEntry<H>): void;
  /** Alerts left unfinished by the last run, oldest first. */
  pending(): Array<{ key: string } & SpoolEntry<H>>;
  /** The alert reached a final answer. The email is deleted; only its hash is remembered. */
  finish(key: string): void;
  /** Every retry failed: the alert is set aside for the merchant instead of being dropped. */
  setAside(key: string): void;
  /** Whether this exact alert already reached a final answer (a mailbox lists it again after a restart). */
  handled(key: string): boolean;
}

export const alertKey = (eml: string) => createHash("sha256").update(eml).digest("hex");

/** Mailboxes are read back 1 to 2 days, so a week of hashes is plenty. */
const REMEMBER_MS = 7 * 24 * 60 * 60_000;

/**
 * Teller's queue on disk: `pending/` (received, being worked on or waiting for a retry), `failed/`
 * (needs the merchant) and `done.json` (hashes of finished alerts). Each write is a rename, so a
 * crash leaves the old file or the new one, never half of one.
 * Privacy: files are readable by this user only, and an email is deleted once it's finished.
 */
export function fileSpool<H = unknown>(dir: string, now: () => number = Date.now): Spool<H> {
  const pendingDir = join(dir, "pending");
  const failedDir = join(dir, "failed");
  const doneFile = join(dir, "done.json");
  for (const d of [dir, pendingDir, failedDir]) mkdirSync(d, { recursive: true, mode: 0o700 });
  const write = (path: string, body: string) => {
    writeFileSync(`${path}.tmp`, body, { mode: 0o600 });
    renameSync(`${path}.tmp`, path);
  };
  const file = (key: string) => join(pendingDir, `${key}.json`);
  const read = <T>(path: string): T | null => {
    try { return JSON.parse(readFileSync(path, "utf8")) as T; } catch { return null; }
  };
  const done = new Map<string, number>(Object.entries(read<Record<string, number>>(doneFile) ?? {}).filter(([, at]) => now() - at < REMEMBER_MS));
  return {
    save: (key, e) => write(file(key), JSON.stringify(e)),
    pending: () => readdirSync(pendingDir)
      .filter((f) => f.endsWith(".json"))
      .flatMap((f) => {
        const e = read<SpoolEntry<H>>(join(pendingDir, f));
        return e && typeof e.eml === "string" ? [{ key: f.slice(0, -5), ...e }] : [];
      })
      .sort((a, b) => a.receivedAt - b.receivedAt),
    finish(key) {
      for (const [k, at] of done) if (now() - at >= REMEMBER_MS) done.delete(k);
      done.set(key, now());
      // Remember first: a crash in between repeats the alert, and the chain refuses a used one.
      write(doneFile, JSON.stringify(Object.fromEntries(done)));
      rmSync(file(key), { force: true });
    },
    setAside(key) {
      if (existsSync(file(key))) renameSync(file(key), join(failedDir, `${key}.json`));
    },
    handled: (key) => done.has(key),
  };
}
