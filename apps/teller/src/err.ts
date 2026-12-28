/**
 * Turns anything thrown into one readable log line. `String(e)` prints "[object Object]" for the
 * plain objects stellar-sdk and RPC calls throw (simulation errors, `{ code, message }`), which
 * hid why the sell desk's tick failed. Never used on email content: these are chain/RPC errors.
 */
export function errMsg(e: unknown, max = 300): string {
  let s: string;
  if (e instanceof Error) s = e.message || e.name;
  else if (typeof e === "string") s = e;
  else {
    try {
      s = JSON.stringify(e) ?? String(e);
    } catch {
      s = String(e);
    }
  }
  return s.slice(0, max);
}

/** Errors a fresh attempt can fix: network trouble, a busy public RPC, a stale sequence number. */
const TRANSIENT = /TRY_AGAIN_LATER|tx_bad_seq|txBadSeq|txTooLate|timeout|ECONNRESET|fetch failed|queue full|retry later|\b(429|502|503|504)\b/i;

export const isTransient = (e: unknown) => TRANSIENT.test(errMsg(e, 2_000));

/** Runs `fn` again, waiting longer each time, while it fails for a transient reason. */
export async function retrying<T>(fn: () => Promise<T>, attempts = 3, waitMs = 2_000): Promise<T> {
  for (let i = 1; ; i++) {
    try {
      return await fn();
    } catch (e) {
      if (i >= attempts || !isTransient(e)) throw e;
      await new Promise((r) => setTimeout(r, waitMs * i));
    }
  }
}
