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
