import { EventEmitter } from "node:events";
import { processAlert, type JobResult, type PipelineConfig, type Prover, type Step, type TellerChain } from "./pipeline";
import { errMsg } from "./err";
import { alertKey, type Spool, type SpoolEntry } from "./spool";

/** Waits between attempts at an alert that failed, about 2 hours in all. */
export const RETRY_MS = [30_000, 2 * 60_000, 10 * 60_000, 30 * 60_000, 75 * 60_000];

export interface TellerOptions {
  /** Where unfinished alerts are kept across restarts. Without it the queue is in memory only. */
  spool?: Spool<Job["hint"]>;
  /** Waits before each retry of a failed attempt; none by default. */
  retryMs?: number[];
}

export interface Job extends JobResult {
  id: string;
  receivedAt: number;
  /** Set by the caller (e.g. the TestBank demo) to link a job to a deal before matching. */
  hint?: { dealId?: string; tampered?: boolean };
  /** Set on a failed attempt that Teller will make again: nobody needs to act yet. */
  retryInMs?: number;
}

export interface Metrics {
  alerts: number;
  released: number;
  /** Platform orders (nfa-attest) proven paid. */
  verified: number;
  rejected: number;
  held: number;
  failed: number;
  flags: number;
  proveMsTotal: number;
  lastHeartbeat: { at: number; tx: string } | null;
  lastError: string | null;
}

/**
 * One merchant's Teller: a queue of alerts processed one at a time (proofs are CPU-bound),
 * a heartbeat loop proving liveness on-chain, and metrics with no email content in them.
 */
export class Teller extends EventEmitter {
  readonly jobs = new Map<string, Job>();
  readonly metrics: Metrics = { alerts: 0, released: 0, verified: 0, rejected: 0, held: 0, failed: 0, flags: 0, proveMsTotal: 0, lastHeartbeat: null, lastError: null };
  private queue: Promise<unknown> = Promise.resolve();
  private seq = 0;
  /** Alerts this Teller already released with, so a resent email is reported as a duplicate. */
  private readonly seen = new Set<string>();
  private timer: NodeJS.Timeout | null = null;
  private flagTimer: NodeJS.Timeout | null = null;
  /** Unfinished alerts by content hash, with the job that is on them. */
  private readonly active = new Map<string, string>();
  private readonly retries = new Set<NodeJS.Timeout>();
  private readonly retryMs: number[];
  private stopped = false;

  constructor(
    private readonly cfg: PipelineConfig,
    private readonly chain: TellerChain & { heartbeat?(adId: number): Promise<string> },
    private readonly prover: Prover,
    private readonly log: (msg: string, data?: Record<string, unknown>) => void = () => {},
    private readonly o: TellerOptions = {},
  ) {
    super();
    this.retryMs = o.retryMs ?? [];
  }

  /** Queues an alert. Returns the job id immediately; follow progress with job(id) or "step" events. */
  submit(eml: string, hint?: Job["hint"]): string {
    const key = alertKey(eml);
    const active = this.o.spool ? this.active.get(key) : undefined;
    if (active) return active; // saved before a restart, and its source has handed it over again
    this.metrics.alerts++;
    return this.start(key, { eml, attempts: 0, receivedAt: Date.now(), ...(hint ? { hint } : {}) });
  }

  /**
   * For sources that list the same email again after a restart (IMAP, Gmail): skips an alert that
   * already reached a final answer. Returns null when it did.
   */
  submitOnce(eml: string): string | null {
    return this.o.spool?.handled(alertKey(eml)) ? null : this.submit(eml);
  }

  /** Picks up the alerts the last run didn't finish. Call once at startup, before the inbox sources. */
  resume(): number {
    const left = this.o.spool?.pending() ?? [];
    for (const { key, ...e } of left) {
      // One last try is always made: the restart may be what fixes it.
      this.start(key, { ...e, attempts: Math.min(e.attempts, this.retryMs.length) });
    }
    if (left.length) this.log("resuming unfinished alerts", { count: left.length });
    return left.length;
  }

  /** One attempt at an alert. A failure (network, prover, submission) is tried again later; a decision is final. */
  private start(key: string, e: SpoolEntry<Job["hint"]>, sameJob?: string): string {
    // A retry keeps the job id: whoever is following the job sees it run again.
    const id = sameJob ?? `${Date.now().toString(36)}-${(this.seq++).toString(36)}`;
    const attempt = e.attempts + 1;
    const job: Job = { id, receivedAt: e.receivedAt, outcome: "held", dealId: e.hint?.dealId ?? null, tx: null, steps: [], ...(e.hint ? { hint: e.hint } : {}) };
    this.jobs.set(id, job);
    this.active.set(key, id);
    // Saved before the caller is told it was received, so its source can let go of the email.
    this.onDisk(() => this.o.spool?.save(key, { ...e, attempts: attempt }));
    this.queue = this.queue.then(async () => {
      const res = await processAlert(e.eml, { ...this.cfg, seen: this.cfg.seen ?? this.seen }, this.chain, this.prover, (s: Step) => {
        job.steps.push(s);
        if (s.step === "matched") job.dealId = s.dealId;
        this.emit("step", id, s);
      });
      Object.assign(job, { outcome: res.outcome, tx: res.tx, dealId: res.dealId ?? job.dealId, steps: res.steps, ...(res.order ? { order: res.order } : {}) });
      const proved = res.steps.find((s) => s.step === "proved");
      if (proved && proved.step === "proved") this.metrics.proveMsTotal += proved.proveMs + proved.witnessMs;
      const last = res.steps[res.steps.length - 1];
      if (res.outcome === "failed" && last && "reason" in last) this.metrics.lastError = last.reason ?? null;
      // Structured log: outcome and ids only, never email content.
      this.log("alert processed", { job: id, outcome: res.outcome, deal: res.dealId, ...(res.order ? { platform: res.order.platform, order: res.order.orderId } : {}), tx: res.tx });
    }).catch((err) => {
      // Say so on the job: a payer waiting on it must see a failure, not silence.
      const step: Step = { step: "failed", at: Date.now(), reason: `couldn't reach Stellar: ${errMsg(err, 200)}` };
      job.outcome = "failed";
      job.steps.push(step);
      this.metrics.lastError = step.reason;
      this.log("queue error", { job: id, error: errMsg(err) });
      this.emit("step", id, step);
    }).then(() => {
      this.settle(key, { ...e, attempts: attempt }, job);
      this.emit("done", id, job);
    });
    // Keep the job map bounded.
    if (this.jobs.size > 500) this.jobs.delete(this.jobs.keys().next().value!);
    return id;
  }

  private settle(key: string, e: SpoolEntry<Job["hint"]>, job: Job) {
    const wait = job.outcome === "failed" ? this.retryMs[e.attempts - 1] : undefined;
    if (wait !== undefined && !this.stopped) {
      job.retryInMs = wait;
      this.log("alert will be tried again", { job: job.id, attempt: e.attempts, inMs: wait });
      const t = setTimeout(() => { this.retries.delete(t); this.start(key, e, job.id); }, wait);
      this.retries.add(t);
      return;
    }
    this.metrics[job.outcome]++;
    this.active.delete(key);
    if (this.stopped && job.outcome === "failed") return; // stays saved for the next run
    this.onDisk(() => (job.outcome === "failed" ? this.o.spool?.setAside(key) : this.o.spool?.finish(key)));
    if (job.outcome === "failed" && this.o.spool) this.log("alert set aside after every retry failed; it needs you", { job: job.id });
  }

  /** A full or read-only disk must not stop an alert from being processed now. */
  private onDisk(f: () => void) {
    try { f(); } catch (e) { this.log("couldn't update the saved queue; a restart now could lose or repeat an alert", { error: errMsg(e, 200) }); }
  }

  /** Alerts being worked on or waiting for a retry. */
  get unfinished() { return this.active.size; }

  job(id: string) { return this.jobs.get(id); }
  jobsForDeal(dealId: string) { return [...this.jobs.values()].filter((j) => j.dealId === dealId); }
  jobsForOrder(platform: string, orderId: string) { return [...this.jobs.values()].filter((j) => j.order?.platform === platform && j.order.orderId === orderId); }

  async heartbeat(adId: number) {
    if (!this.chain.heartbeat) return;
    try {
      const tx = await this.chain.heartbeat(adId);
      this.metrics.lastHeartbeat = { at: Date.now(), tx };
      this.log("heartbeat", { ad: adId, tx });
    } catch (e) {
      this.metrics.lastError = `heartbeat: ${(e as Error).message.slice(0, 200)}`;
      this.log("heartbeat failed", { ad: adId, error: (e as Error).message.slice(0, 200) });
    }
  }

  /**
   * Auto-flag (T25): a payer proved a debit (deal is PaidClaimed) but no matching credit has
   * been proven by `flagAt`, the claim time plus the deal's own `auto_flag_after`. Teller raises "not received", bonded from the
   * ad's reserve, so a reversed or fake transfer goes to an arbiter instead of defaulting.
   * A late credit proof still releases the deal and refunds the bonds (T29).
   */
  private flagged = new Set<string>();

  /** One auto-flag pass over PaidClaimed deals. Returns the ids it flagged. */
  async autoFlagOnce(deals: Array<{ id: bigint; flagAt: bigint }>, nowSecs = BigInt(Math.floor(Date.now() / 1000))): Promise<string[]> {
    const chain = this.chain as unknown as { flagNotReceived?: (id: bigint) => Promise<string> };
    if (typeof chain.flagNotReceived !== "function") return [];
    const out: string[] = [];
    for (const d of deals) {
      const id = d.id.toString();
      if (this.flagged.has(id) || nowSecs < d.flagAt) continue;
      // Skip a deal whose credit Teller released or is proving (a matched credit whose submission
      // failed still means the payer paid). A credit Teller *held* (it also matched a platform
      // order, or the sender's name didn't match) settled nothing here, so the deal is flagged:
      // one naira payment can't settle an order and win a default on an escrow deal too (T53).
      if (this.jobsForDeal(id).some((j) => j.outcome === "released" || (j.steps.some((s) => s.step === "matched") && !j.steps.some((s) => s.step === "held")))) continue;
      this.flagged.add(id);
      try {
        const tx = await chain.flagNotReceived(d.id);
        this.metrics.flags++;
        out.push(id);
        this.log("auto-flagged: no credit after the payer's debit claim", { deal: id, tx });
        this.emit("flagged", id, tx);
      } catch (e) {
        this.flagged.delete(id);
        this.log("auto-flag failed", { deal: id, error: (e as Error).message.slice(0, 200) });
      }
    }
    return out;
  }

  /**
   * Auto-flag (T25): a payer proved a debit (deal is PaidClaimed) but no matching credit has
   * been proven by `flagAt`, the claim time plus the deal's own `auto_flag_after`. Teller raises "not received", bonded from the
   * ad's reserve, so a reversed or fake transfer goes to an arbiter instead of defaulting.
   * A late credit proof still releases the deal and refunds the bonds (T29).
   */
  startAutoFlag(paidClaimed: () => Promise<Array<{ id: bigint; flagAt: bigint }>>, everySecs = 30) {
    const tick = async () => this.autoFlagOnce(await paidClaimed());
    this.flagTimer = setInterval(() => { tick().catch((e) => this.log("auto-flag loop error", { error: errMsg(e, 200) })); }, everySecs * 1000);
  }

  startHeartbeat(adIds: () => number[], everySecs = 600) {
    const beat = async () => { for (const id of adIds()) await this.heartbeat(id); };
    void beat();
    this.timer = setInterval(beat, everySecs * 1000);
  }

  stop() { this.stopped = true; for (const t of this.retries) clearTimeout(t); if (this.timer) clearInterval(this.timer); if (this.flagTimer) clearInterval(this.flagTimer); }
}
