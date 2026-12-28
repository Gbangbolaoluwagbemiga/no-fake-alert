/**
 * One Stellar account can have only one pending transaction: a second one submitted before
 * the first is included gets TRY_AGAIN_LATER or a stale sequence number. Everything the API
 * signs with one key (desk merchant: faucet, liquidity, refunds; arbiter: rulings) goes
 * through `serial(account, fn)`, which runs submissions for that account one at a time.
 * Only wrap single submissions, never a function that itself calls serial() for the same
 * account, or it would wait on itself.
 */
const chains = new Map<string, Promise<unknown>>();

export function serial<T>(account: string, fn: () => Promise<T>): Promise<T> {
  const prev = chains.get(account) ?? Promise.resolve();
  const run = prev.then(fn, fn);
  const settled = run.then(() => undefined, () => undefined);
  chains.set(account, settled);
  void settled.then(() => { if (chains.get(account) === settled) chains.delete(account); });
  return run;
}

const TRANSIENT = /TRY_AGAIN_LATER|tx_bad_seq|txBadSeq|txTooLate|timeout|ECONNRESET|fetch failed|queue full|retry later|503|504/i;

/** Retries a submission that failed for a reason that a fresh attempt can fix. */
export async function retrying<T>(fn: () => Promise<T>, attempts = 3, waitMs = 2000): Promise<T> {
  for (let i = 1; ; i++) {
    try {
      return await fn();
    } catch (e) {
      if (i >= attempts || !TRANSIENT.test(errorText(e))) throw e;
      await new Promise((r) => setTimeout(r, waitMs * i));
    }
  }
}

function errorText(e: unknown): string {
  const ex = e as { message?: string; response?: { data?: { extras?: { result_codes?: unknown } } } };
  return `${ex?.message ?? String(e)} ${JSON.stringify(ex?.response?.data?.extras?.result_codes ?? "")}`;
}

/**
 * Builds and sends one contract call for `account`, inside the account's queue. The build
 * (simulation) happens in the queue too, so it always sees the account's current sequence
 * number; building outside and sending inside let two calls from one account collide (the
 * second carried a stale sequence). On a transient failure the call is rebuilt and resent.
 * `send` turns a build into a sent transaction; stellar.ts passes the fee-bump fallback.
 */
export function submit<T>(
  account: string,
  build: () => Promise<{ signAndSend(): Promise<T> }>,
  send: (b: () => Promise<{ signAndSend(): Promise<T> }>) => Promise<T> = async (b) => (await b()).signAndSend(),
): Promise<T> {
  return serial(account, () => retrying(() => send(build)));
}
