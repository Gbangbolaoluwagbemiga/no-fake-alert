/**
 * The public RPC refuses calls when it is overloaded: `{ code: -32004, message: "preflight
 * queue full; retry later" }`, thrown as a plain object. Nothing was processed, so the same
 * call can safely be made again.
 */
export function isRpcBusy(e: unknown): boolean {
  const x = e as { code?: unknown; message?: unknown } | null;
  return x?.code === -32004 || /queue full|retry later/i.test(typeof e === "string" ? e : String(x?.message ?? ""));
}

/** Runs a read or a simulation again, waiting longer each time, while the RPC is busy. Not for sending transactions. */
export async function whileBusy<T>(fn: () => Promise<T>, attempts = 5, waitMs = 1_000): Promise<T> {
  for (let i = 1; ; i++) {
    try {
      return await fn();
    } catch (e) {
      if (i >= attempts || !isRpcBusy(e)) throw e;
      await new Promise((r) => setTimeout(r, waitMs * i));
    }
  }
}

/** The same object, with every async method retried while the RPC is busy. */
export function retryReads<R extends object>(reads: R): R {
  return new Proxy(reads, {
    get(target, prop, receiver) {
      const v = Reflect.get(target, prop, receiver) as unknown;
      return typeof v === "function" ? (...a: unknown[]) => whileBusy(() => (v as (...x: unknown[]) => Promise<unknown>).apply(target, a)) : v;
    },
  });
}

/**
 * Each ad, deal and merchant is one request to Stellar's public server. Asking for hundreds at once
 * gets most of them refused as "busy" and retried, so lists are read a few at a time.
 */
const AT_ONCE = 8;
export async function readEach<A, B>(items: A[], read: (item: A) => Promise<B>): Promise<B[]> {
  const out = new Array<B>(items.length);
  let next = 0;
  await Promise.all(Array.from({ length: Math.min(AT_ONCE, items.length) }, async () => {
    while (next < items.length) { const i = next++; out[i] = await read(items[i]!); }
  }));
  return out;
}
