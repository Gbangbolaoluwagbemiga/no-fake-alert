/**
 * Neither fetch nor the Stellar RPC client gives up on a stalled connection by default, and a
 * request that never settles freezes every query waiting on it (React Query dedupes polls onto
 * the pending fetch). On a flaky mobile network that left a deal page showing "Waiting for
 * payment" after the USDC was already released. Every read gets a deadline instead, so the next
 * poll can try again.
 */
export class TimeoutError extends Error {}

export function withTimeout<T>(p: Promise<T>, ms: number, what: string): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const deadline = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new TimeoutError(`${what} didn't answer in ${Math.round(ms / 1000)} s. Retrying…`)), ms);
  });
  return Promise.race([p, deadline]).finally(() => clearTimeout(timer));
}

/** The same object, with every method that returns a promise held to a deadline. */
export function timedMethods<T extends object>(target: T, ms: number, what: string): T {
  return new Proxy(target, {
    get(obj, key, receiver) {
      const v = Reflect.get(obj, key, receiver) as unknown;
      if (typeof v !== "function") return v;
      return (...args: unknown[]) => {
        const out = (v as (...a: unknown[]) => unknown).apply(obj, args);
        return out instanceof Promise ? withTimeout(out, ms, what) : out;
      };
    },
  });
}
