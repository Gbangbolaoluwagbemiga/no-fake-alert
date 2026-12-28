import postgres from "postgres";
import type { IndexedEvent } from "./indexer";

/**
 * Off-chain counters only: things the chain can't know, like forged alerts that were
 * rejected before reaching it. Labelled as off-chain wherever they're shown. Postgres when
 * DATABASE_URL is set (Railway), memory otherwise.
 */
export interface Store {
  incr(key: string, by?: number): Promise<void>;
  counters(): Promise<Record<string, number>>;
  /** Records a job summary (no email content). */
  saveJob(j: { id: string; dealId: string | null; outcome: string; tx: string | null; steps: unknown }): Promise<void>;
  jobsForDeal(dealId: string): Promise<Array<{ id: string; outcome: string; tx: string | null; steps: unknown; created_at: string }>>;
  /** Indexer: events and the resumable RPC cursor. */
  cursor(): Promise<string | null>;
  save(events: IndexedEvent[], cursor: string): Promise<void>;
  /** How many events are stored for this deployment. */
  eventCount(): Promise<number>;
  /** `payer` matches the `payer` field of the event (deal_opened). */
  events(q: { dealId?: string; contract?: string; topic?: string; payer?: string; limit?: number }): Promise<IndexedEvent[]>;
  /** Off-chain evidence bundles; only their SHA-256 goes on-chain. */
  putEvidence(e: { hash: string; dealId: string; by: string; body: unknown }): Promise<void>;
  evidence(dealId: string): Promise<Array<{ hash: string; by: string; body: unknown; created_at: string }>>;
  /** Small key/value records (KYC results). */
  getKv(key: string): Promise<string | null>;
  setKv(key: string, value: string): Promise<void>;
}

/**
 * `scope` names the deployment (the escrow contract id). Every release starts deal ids at 0, so
 * events, jobs, evidence, push subscriptions and the indexer cursor are kept per deployment:
 * deal 0 of a new escrow never inherits the timeline of deal 0 of an old one. Counters and KYC
 * records are not deployment-specific and stay shared.
 */
export async function openStore(url?: string, scope = "default"): Promise<Store> {
  if (!url) {
    const c: Record<string, number> = {};
    const jobs: Array<{ id: string; dealId: string | null; outcome: string; tx: string | null; steps: unknown; created_at: string }> = [];
    const evMap = new Map<string, IndexedEvent>();
    const ev: Array<{ hash: string; dealId: string; by: string; body: unknown; created_at: string }> = [];
    let cur: string | null = null;
    const kv = new Map<string, string>();
    return {
      async getKv(k) { return kv.get(k) ?? null; },
      async setKv(k, v) { kv.set(k, v); },
      async incr(k, by = 1) { c[k] = (c[k] ?? 0) + by; },
      async counters() { return { ...c }; },
      async saveJob(j) { jobs.push({ ...j, created_at: new Date().toISOString() }); if (jobs.length > 1000) jobs.shift(); },
      async jobsForDeal(d) { return jobs.filter((j) => j.dealId === d); },
      async cursor() { return cur; },
      async save(evs, c) { for (const e of evs) if (!evMap.has(e.id)) { evMap.set(e.id, e); } cur = c; },
      async eventCount() { return evMap.size; },
      async events(q) {
        return [...evMap.values()].filter((e) => (!q.dealId || e.dealId === q.dealId) && (!q.contract || e.contract === q.contract) && (!q.topic || e.topic === q.topic) && (!q.payer || (e.value as { payer?: unknown }).payer === q.payer))
          .sort((a, b) => b.ledger - a.ledger).slice(0, q.limit ?? 100);
      },
      async putEvidence(e) { ev.push({ ...e, created_at: new Date().toISOString() }); },
      async evidence(d) { return ev.filter((e) => e.dealId === d); },
    };
  }
  const sql = postgres(url, { max: 4, idle_timeout: 30 });
  await sql`create table if not exists counters (key text primary key, value bigint not null default 0)`;
  await sql`create table if not exists jobs (id text primary key, deal_id text, outcome text not null, tx text, steps jsonb not null, created_at timestamptz not null default now())`;
  await sql`create index if not exists jobs_deal on jobs (deal_id)`;
  await sql`create table if not exists events (id text primary key, ledger int not null, tx text not null, contract text not null, topic text not null, deal_id text, value jsonb not null, at timestamptz not null)`;
  await sql`create index if not exists events_deal on events (deal_id)`;
  await sql`create index if not exists events_contract on events (contract, ledger desc)`;
  await sql`create table if not exists kv (key text primary key, value text not null)`;
  await sql`create table if not exists evidence (hash text primary key, deal_id text not null, by_party text not null, body jsonb not null, created_at timestamptz not null default now())`;
  for (const t of ["events", "jobs", "evidence"]) await sql`alter table ${sql(t)} add column if not exists scope text not null default ''`;
  const kvKey = (k: string) => (k.startsWith("push.deal.") ? `${scope}:${k}` : k);
  return {
    async getKv(k) {
      const r = await sql<{ value: string }[]>`select value from kv where key = ${kvKey(k)}`;
      return r[0]?.value ?? null;
    },
    async setKv(k, v) { await sql`insert into kv (key, value) values (${kvKey(k)}, ${v}) on conflict (key) do update set value = excluded.value`; },
    async incr(k, by = 1) { await sql`insert into counters (key, value) values (${k}, ${by}) on conflict (key) do update set value = counters.value + ${by}`; },
    async counters() {
      const rows = await sql<{ key: string; value: string }[]>`select key, value from counters`;
      return Object.fromEntries(rows.map((r) => [r.key, Number(r.value)]));
    },
    async saveJob(j) {
      await sql`insert into jobs (id, deal_id, outcome, tx, steps, scope) values (${j.id}, ${j.dealId}, ${j.outcome}, ${j.tx}, ${sql.json(j.steps as never)}, ${scope})
        on conflict (id) do update set outcome = excluded.outcome, tx = excluded.tx, steps = excluded.steps, deal_id = excluded.deal_id`;
    },
    async jobsForDeal(d) {
      return sql<Array<{ id: string; outcome: string; tx: string | null; steps: unknown; created_at: string }>>`
        select id, outcome, tx, steps, created_at from jobs where deal_id = ${d} and scope = ${scope} order by created_at`;
    },
    async cursor() {
      const r = await sql<{ value: string }[]>`select value from kv where key = ${`indexer.cursor:${scope}`}`;
      return r[0]?.value ?? null;
    },
    async save(evs, c) {
      await sql.begin(async (tx) => {
        for (const e of evs) {
          await tx`insert into events (id, ledger, tx, contract, topic, deal_id, value, at, scope)
            values (${e.id}, ${e.ledger}, ${e.tx}, ${e.contract}, ${e.topic}, ${e.dealId}, ${tx.json(e.value as never)}, ${e.at}, ${scope}) on conflict (id) do nothing`;
        }
        await tx`insert into kv (key, value) values (${`indexer.cursor:${scope}`}, ${c}) on conflict (key) do update set value = excluded.value`;
      });
    },
    async eventCount() {
      const r = await sql<{ n: number }[]>`select count(*)::int as n from events where scope = ${scope}`;
      return r[0]?.n ?? 0;
    },
    async events(q) {
      const rows = await sql<Array<{ id: string; ledger: number; tx: string; contract: string; topic: string; deal_id: string | null; value: unknown; at: Date }>>`
        select * from events where scope = ${scope}
        ${q.dealId ? sql`and deal_id = ${q.dealId}` : sql``}
        ${q.contract ? sql`and contract = ${q.contract}` : sql``}
        ${q.topic ? sql`and topic = ${q.topic}` : sql``}
        ${q.payer ? sql`and value->>'payer' = ${q.payer}` : sql``}
        order by ledger desc limit ${q.limit ?? 100}`;
      return rows.map((r) => ({ id: r.id, ledger: r.ledger, tx: r.tx, contract: r.contract, topic: r.topic, dealId: r.deal_id, value: r.value, at: new Date(r.at).toISOString() }));
    },
    async putEvidence(e) {
      await sql`insert into evidence (hash, deal_id, by_party, body, scope) values (${e.hash}, ${e.dealId}, ${e.by}, ${sql.json(e.body as never)}, ${scope}) on conflict (hash) do nothing`;
    },
    async evidence(d) {
      const rows = await sql<Array<{ hash: string; by_party: string; body: unknown; created_at: Date }>>`select * from evidence where deal_id = ${d} and scope = ${scope} order by created_at`;
      return rows.map((r) => ({ hash: r.hash, by: r.by_party, body: r.body, created_at: new Date(r.created_at).toISOString() }));
    },
  };
}
