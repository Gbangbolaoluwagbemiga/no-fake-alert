/** Fixed-window limiter, per key. In memory: the API runs as one instance. */
export function limiter(max: number, windowMs: number) {
  const hits = new Map<string, { n: number; reset: number }>();
  return (key: string): { ok: boolean; retryAfter: number } => {
    const now = Date.now();
    const h = hits.get(key);
    if (!h || h.reset <= now) {
      hits.set(key, { n: 1, reset: now + windowMs });
      if (hits.size > 10_000) for (const [k, v] of hits) if (v.reset <= now) hits.delete(k);
      return { ok: true, retryAfter: 0 };
    }
    if (h.n >= max) return { ok: false, retryAfter: Math.ceil((h.reset - now) / 1000) };
    h.n++;
    return { ok: true, retryAfter: 0 };
  };
}
