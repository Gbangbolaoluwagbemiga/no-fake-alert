/**
 * Keeps the running desk's ads open for buyers. During a hosted deploy the new server starts
 * while the old one still runs: it finds the ads active, then the old one pauses them as it
 * stops, and nothing would open them again. The server that keeps running puts that right.
 */
export function keepActive(o: {
  adIds: () => Array<number | null>;
  isActive: (adId: number) => Promise<boolean>;
  activate: (adId: number) => Promise<unknown>;
  log: (m: string, d?: Record<string, unknown>) => void;
}) {
  let stopped = false;
  let running: Promise<void> | null = null;
  async function pass() {
    for (const id of o.adIds()) {
      if (id === null || stopped) continue;
      try {
        // `stopped` is read again after the lookup: a server that is stopping must not reopen an ad.
        if ((await o.isActive(id)) || stopped) continue;
        await o.activate(id);
        o.log("desk ad reopened: it was paused while this server runs", { ad: id });
      } catch (e) {
        o.log("desk ad check failed", { ad: id, error: String((e as Error).message).slice(0, 200) });
      }
    }
  }
  return {
    /** One check of every ad; overlapping calls share the one in progress. */
    check: () => (running ??= pass().finally(() => { running = null; })),
    /** Stops for good and waits for a check in progress, so a pause sent next is the last word. */
    async stop() { stopped = true; await running; },
  };
}
