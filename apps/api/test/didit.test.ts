import { createHmac } from "node:crypto";
import { describe, expect, it } from "vitest";
import { canonicalJson, diditClient, parseDecision, verifyWebhook } from "../src/didit";
import { kycService } from "../src/kyc";
import { kycRoutes } from "../src/kyc-routes";
import { openStore } from "../src/store";

const SECRET = "test-webhook-secret-123";
const SESSION = "11111111-2222-3333-4444-555555555555";
const ALICE = `G${"A".repeat(55)}`;
const MALLORY = `G${"B".repeat(55)}`;

/** Python's json.dumps(sort_keys=True, separators=(",", ":"), ensure_ascii=False) with whole floats as ints. */
const PY_CANONICAL = `{"decision":{"a":[{"a":"Adébayo","b":2}],"empty":{},"z":1},"event_id":"e-1","score":12.5,"session_id":"${SESSION}","status":"Approved","timestamp":1766400000,"vendor_data":"GABC"}`;
const PY_HMAC = "e6a1ec1ffc056bec0d831fcbbaf21e302829fa8e602e99c6e20855979c061433";

/** A stand-in for Didit's API: records the requests and answers with whatever decision the test sets. */
function fakeDidit(decision: Record<string, unknown>) {
  const calls: Array<{ url: string; init?: RequestInit }> = [];
  const f = (async (url: string | URL, init?: RequestInit) => {
    calls.push({ url: String(url), ...(init ? { init } : {}) });
    if (String(url).endsWith("/v3/session/")) return Response.json({ session_id: SESSION, url: `https://verify.didit.me/session/${SESSION}`, status: "Not Started" }, { status: 201 });
    if (String(url).includes("/decision/")) return Response.json(decision.current);
    return new Response("not found", { status: 404 });
  }) as typeof fetch;
  return { calls, f };
}
const approved = (vendor: string) => ({ session_id: SESSION, status: "Approved", vendor_data: vendor, id_verifications: [{ first_name: "Tunde", last_name: "Adébayo", status: "Approved" }] });
const signed = (body: object, ts = Math.floor(Date.now() / 1000), secret = SECRET) => {
  const raw = JSON.stringify(body);
  return { raw, headers: { "x-signature-v2": createHmac("sha256", secret).update(canonicalJson(JSON.parse(raw))).digest("hex"), "x-timestamp": String(ts), "content-type": "application/json" } };
};

async function setup(decision = { current: approved(ALICE) as Record<string, unknown> }, apiKey = "k".repeat(32)) {
  const d = fakeDidit(decision);
  const store = await openStore();
  const kyc = kycService(store, "mock", diditClient({ apiKey, workflowId: "wf", webhookSecret: SECRET, callbackUrl: "https://app.example/kyc/done" }, d.f));
  return { d, store, kyc, app: kycRoutes(kyc, SECRET), decision };
}

describe("Didit webhook signature (X-Signature-V2)", () => {
  it("builds the same canonical JSON and HMAC as Didit's Python reference", () => {
    const body = JSON.parse(`{"status":"Approved","session_id":"${SESSION}","vendor_data":"GABC","event_id":"e-1","decision":{"z":1.0,"a":[{"b":2,"a":"Adébayo"}],"empty":{}},"timestamp":1766400000,"score":12.5}`);
    expect(canonicalJson(body)).toBe(PY_CANONICAL);
    expect(createHmac("sha256", SECRET).update(canonicalJson(body)).digest("hex")).toBe(PY_HMAC);
  });
  it("accepts a fresh, correctly signed body and the previous secret's signature; refuses edits, old timestamps and wrong keys", () => {
    const now = 1766400000;
    const s = signed({ session_id: SESSION, status: "Approved" }, now);
    const h = { signature: s.headers["x-signature-v2"], timestamp: String(now) };
    expect(verifyWebhook(s.raw, h, SECRET, now)).toMatchObject({ status: "Approved" });
    expect(verifyWebhook(s.raw, { previous: h.signature, signature: "00".repeat(32), timestamp: h.timestamp }, SECRET, now)).not.toBeNull();
    expect(verifyWebhook(s.raw.replace("Approved", "Approveb"), h, SECRET, now)).toBeNull();
    expect(verifyWebhook(s.raw, h, SECRET, now + 301)).toBeNull();
    expect(verifyWebhook(s.raw, h, "another-secret-xxxxxxxx", now)).toBeNull();
    expect(verifyWebhook(s.raw, { timestamp: h.timestamp }, SECRET, now)).toBeNull();
    expect(verifyWebhook("not json", h, SECRET, now)).toBeNull();
  });
});

describe("Didit KYC (ID document + liveness)", () => {
  it("opens a session with the workflow, the address as vendor_data and the callback; the key stays server-side", async () => {
    const { d, app } = await setup();
    const r = await app.request("/didit/session", { method: "POST", body: JSON.stringify({ address: ALICE }), headers: { "content-type": "application/json" } });
    expect(await r.json()).toEqual({ url: `https://verify.didit.me/session/${SESSION}`, sessionId: SESSION });
    const sent = JSON.parse(String(d.calls[0]!.init!.body));
    expect(sent).toEqual({ workflow_id: "wf", vendor_data: ALICE, callback: "https://app.example/kyc/done" });
    expect((d.calls[0]!.init!.headers as Record<string, string>)["x-api-key"]).toBe("k".repeat(32));
  });
  it("stores the document's name only after Didit itself says Approved, and replaces a mock record", async () => {
    const { app, kyc, decision } = await setup({ current: { session_id: SESSION, status: "In Progress" } });
    await kyc.mockVerify(ALICE, "Typed Name");
    await kyc.startDidit(ALICE);
    const post = (p: string, b: object) => app.request(p, { method: "POST", body: JSON.stringify(b), headers: { "content-type": "application/json" } });
    expect(await (await post("/didit/complete", { sessionId: SESSION })).json()).toEqual({ status: "In Progress", verified: false });
    expect((await kyc.get(ALICE))?.provider).toBe("mock");
    decision.current = approved(ALICE);
    expect(await (await post("/didit/complete", { sessionId: SESSION })).json()).toEqual({ status: "Approved", verified: true });
    expect(await kyc.get(ALICE)).toMatchObject({ name: "ADEBAYO TUNDE", provider: "didit" });
    expect(await (await app.request(`/${ALICE}`)).json()).toMatchObject({ verified: true, provider: "didit", mock: false, offers: { mock: true, didit: true } });
  });
  it("a sandbox key marks the offer and the stored name as test data; a live key doesn't", async () => {
    for (const [prefix, sandbox] of [["sk_test_", true], ["sk_live_", false]] as const) {
      const { app, kyc } = await setup(undefined, prefix + "x".repeat(43));
      await kyc.startDidit(ALICE);
      await kyc.completeDidit(SESSION);
      expect(await (await app.request(`/${ALICE}`)).json()).toMatchObject({ verified: true, provider: "didit", sandbox, offers: { diditSandbox: sandbox } });
    }
  });
  it("refuses sessions it didn't open, and a decision whose vendor_data is another address", async () => {
    const { kyc, decision } = await setup();
    expect(await kyc.completeDidit(SESSION)).toMatchObject({ ok: false, error: /Unknown/ });
    await kyc.startDidit(ALICE);
    decision.current = approved(MALLORY);
    expect(await kyc.completeDidit(SESSION)).toMatchObject({ ok: false, error: /another address/ });
    expect(await kyc.get(ALICE)).toBeNull();
    expect(await kyc.get(MALLORY)).toBeNull();
  });
  it("a webhook is only a cue: the name comes from the re-fetched decision, never from the webhook body", async () => {
    const { app, kyc } = await setup();
    await kyc.startDidit(ALICE);
    const forgedName = { event_id: "ev-1", session_id: SESSION, status: "Approved", vendor_data: ALICE, decision: { id_verifications: [{ first_name: "Forged", last_name: "Person" }] } };
    const s = signed(forgedName);
    const r = await app.request("/didit/webhook", { method: "POST", body: s.raw, headers: s.headers });
    expect(r.status).toBe(200);
    expect(await kyc.get(ALICE)).toMatchObject({ name: "ADEBAYO TUNDE", provider: "didit" });
  });
  it("rejects unsigned or tampered webhooks, and ignores a repeated event id", async () => {
    const { app, kyc, d } = await setup();
    await kyc.startDidit(ALICE);
    const s = signed({ event_id: "ev-2", session_id: SESSION, status: "Approved" });
    expect((await app.request("/didit/webhook", { method: "POST", body: s.raw, headers: { "content-type": "application/json", "x-timestamp": s.headers["x-timestamp"] } })).status).toBe(401);
    expect((await app.request("/didit/webhook", { method: "POST", body: s.raw.replace("ev-2", "ev-3"), headers: s.headers })).status).toBe(401);
    expect((await app.request("/didit/webhook", { method: "POST", body: s.raw, headers: s.headers })).status).toBe(200);
    const before = d.calls.length;
    expect(await (await app.request("/didit/webhook", { method: "POST", body: s.raw, headers: s.headers })).json()).toMatchObject({ duplicate: true });
    expect(d.calls.length).toBe(before);
  });
  it("answers 500 when Didit is down, so the delivery is retried and not lost", async () => {
    const store = await openStore();
    let down = true;
    const f = (async (url: string | URL) => {
      if (String(url).endsWith("/v3/session/")) return Response.json({ session_id: SESSION, url: "https://verify.didit.me/x" });
      return down ? new Response("down", { status: 503 }) : Response.json(approved(ALICE));
    }) as typeof fetch;
    const kyc = kycService(store, "didit", diditClient({ apiKey: "k".repeat(32), workflowId: "wf", webhookSecret: SECRET }, f));
    const app = kycRoutes(kyc, SECRET);
    await kyc.startDidit(ALICE);
    const s = signed({ event_id: "ev-9", session_id: SESSION, status: "Approved" });
    expect((await app.request("/didit/webhook", { method: "POST", body: s.raw, headers: s.headers })).status).toBe(500);
    down = false;
    expect((await app.request("/didit/webhook", { method: "POST", body: s.raw, headers: s.headers })).status).toBe(200);
    expect((await kyc.get(ALICE))?.provider).toBe("didit");
    expect(kyc.offers).toEqual({ mock: false, didit: true, diditSandbox: false });
  });
  it("routes answer 503 when Didit isn't configured (the hosted demo without keys)", async () => {
    const app = kycRoutes(kycService(await openStore(), "mock"), undefined);
    expect((await app.request("/didit/session", { method: "POST", body: JSON.stringify({ address: ALICE }), headers: { "content-type": "application/json" } })).status).toBe(503);
    expect((await app.request("/didit/webhook", { method: "POST", body: "{}" })).status).toBe(503);
  });
  it("reads the name from the ID document check in both decision shapes", () => {
    expect(parseDecision({ session_id: "s", status: "Approved", id_verification: { first_name: "A", last_name: "B" } })).toMatchObject({ firstName: "A", lastName: "B" });
    expect(parseDecision({ session_id: "s", status: "Declined" })).toMatchObject({ firstName: null, vendorData: null });
  });
});
