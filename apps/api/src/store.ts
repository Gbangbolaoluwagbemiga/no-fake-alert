import postgres from "postgres";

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
}

export async function openStore(url?: string): Promise<Store> {
  if (!url) {
    const c: Record<string, number> = {};
    const jobs: Array<{ id: string; dealId: string | null; outcome: string; tx: string | null; steps: unknown; created_at: string }> = [];
    return {
      async incr(k, by = 1) { c[k] = (c[k] ?? 0) + by; },
      async counters() { return { ...c }; },
      async saveJob(j) { jobs.push({ ...j, created_at: new Date().toISOString() }); if (jobs.length > 1000) jobs.shift(); },
      async jobsForDeal(d) { return jobs.filter((j) => j.dealId === d); },
    };
  }
  const sql = postgres(url, { max: 4, idle_timeout: 30 });
  await sql`create table if not exists counters (key text primary key, value bigint not null default 0)`;
  await sql`create table if not exists jobs (id text primary key, deal_id text, outcome text not null, tx text, steps jsonb not null, created_at timestamptz not null default now())`;
  await sql`create index if not exists jobs_deal on jobs (deal_id)`;
  return {
    async incr(k, by = 1) { await sql`insert into counters (key, value) values (${k}, ${by}) on conflict (key) do update set value = counters.value + ${by}`; },
    async counters() {
      const rows = await sql<{ key: string; value: string }[]>`select key, value from counters`;
      return Object.fromEntries(rows.map((r) => [r.key, Number(r.value)]));
    },
    async saveJob(j) {
      await sql`insert into jobs (id, deal_id, outcome, tx, steps) values (${j.id}, ${j.dealId}, ${j.outcome}, ${j.tx}, ${sql.json(j.steps as never)})
        on conflict (id) do update set outcome = excluded.outcome, tx = excluded.tx, steps = excluded.steps, deal_id = excluded.deal_id`;
    },
    async jobsForDeal(d) {
      return sql<Array<{ id: string; outcome: string; tx: string | null; steps: unknown; created_at: string }>>`
        select id, outcome, tx, steps, created_at from jobs where deal_id = ${d} order by created_at`;
    },
  };
}
