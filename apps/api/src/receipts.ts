import { createHash } from "node:crypto";
import { Hono } from "hono";
import { z } from "zod";
import { checkReceipt, RECEIPT_LIMITS, ReceiptUncheckedError, type NfaNetwork, type ReceiptCheck } from "@nofakealert/sdk";
import type { Store } from "./store";
import { limiter } from "./ratelimit";

/**
 * Shareable payment receipts for traders on any platform (D-032).
 *
 * A trader proves a bank alert in their own browser and publishes the proof here. This service
 * only stores bytes: it re-checks each proof against Stellar before storing it (so junk can't be
 * published), and the receipt page re-checks it against Stellar again on every view, so a
 * receipt can't be faked by us or anyone else. Receipts are indexed by the alert's nullifier, so
 * one genuine alert shown to two people is visible on both receipts.
 */
export const RECEIPT_ID = /^[0-9a-f]{20}$/;
const MAX_PER_ALERT = 50;

const b64 = z.string().max(Math.ceil((RECEIPT_LIMITS.proofBytes * 4) / 3) + 8).regex(/^[A-Za-z0-9+/]+={0,2}$/);
const Body = z.object({ circuit: z.string().regex(/^[a-z0-9_]{1,32}$/), proof: b64, publicInputs: b64 });

export interface StoredReceipt { circuit: string; proof: string; publicInputs: string; createdAt: string; nullifier: string }

/** Same bytes, same id: publishing a receipt twice returns the first one. */
export const receiptId = (circuit: string, proof: Buffer, inputs: Buffer) =>
  createHash("sha256").update(circuit).update(proof).update(inputs).digest("hex").slice(0, 20);

export function receipts(o: { net: NfaNetwork; store: Store; check?: typeof checkReceipt; ip: (c: { req: { header(n: string): string | undefined } }) => string }) {
  const check = o.check ?? checkReceipt;
  const perIp = limiter(20, 60 * 60_000);
  const sameAlert = async (nullifier: string): Promise<string[]> => JSON.parse((await o.store.getKv(`receipt.alert:${nullifier}`)) ?? "[]");
  const app = new Hono();

  app.post("/", async (c) => {
    const b = Body.safeParse(await c.req.json().catch(() => ({})));
    if (!b.success) return c.json({ error: "Send { circuit, proof, publicInputs } with the proof and inputs base64-encoded." }, 400);
    const proof = Buffer.from(b.data.proof, "base64");
    const inputs = Buffer.from(b.data.publicInputs, "base64");
    const id = receiptId(b.data.circuit, proof, inputs);
    const existing = await o.store.getKv(`receipt:${id}`);
    if (existing) {
      const r = JSON.parse(existing) as StoredReceipt;
      return c.json({ id, sameAlert: await sameAlert(r.nullifier) });
    }
    const lim = perIp(o.ip(c));
    if (!lim.ok) return c.json({ error: `Receipt limit reached. Try again in ${lim.retryAfter}s.` }, 429);
    const v: ReceiptCheck | null = await check({ circuit: b.data.circuit, proof, publicInputs: inputs }, o.net).catch((e) => {
      if (e instanceof ReceiptUncheckedError) return null;
      throw e;
    });
    if (!v) return c.json({ error: new ReceiptUncheckedError().message }, 503);
    if (!v.ok) return c.json({ error: v.reason }, 422);
    // A circuit accepts any signing key; only the registry says whose it is. Without this, someone
    // could sign an "Access Bank" alert with their own key and share a receipt that names the bank.
    if (!v.keyRegistered) return c.json({ error: "The key that signed this alert isn't in the on-chain registry, so it can't have a receipt." }, 422);
    const ids = await sameAlert(v.facts.nullifier);
    if (ids.length >= MAX_PER_ALERT) return c.json({ error: "This alert already has too many receipts." }, 409);
    const stored: StoredReceipt = { circuit: b.data.circuit, proof: b.data.proof, publicInputs: b.data.publicInputs, createdAt: new Date().toISOString(), nullifier: v.facts.nullifier };
    await o.store.setKv(`receipt:${id}`, JSON.stringify(stored));
    await o.store.setKv(`receipt.alert:${v.facts.nullifier}`, JSON.stringify([...ids, id]));
    void o.store.incr("receipts");
    return c.json({ id, sameAlert: [...ids, id] }, 201);
  });

  app.get("/:id", async (c) => {
    const id = c.req.param("id");
    if (!RECEIPT_ID.test(id)) return c.json({ error: "No such receipt." }, 404);
    const raw = await o.store.getKv(`receipt:${id}`);
    if (!raw) return c.json({ error: "No such receipt." }, 404);
    const r = JSON.parse(raw) as StoredReceipt;
    return c.json({ id, circuit: r.circuit, proof: r.proof, publicInputs: r.publicInputs, createdAt: r.createdAt, sameAlert: await sameAlert(r.nullifier) });
  });

  return app;
}
