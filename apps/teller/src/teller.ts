import { EventEmitter } from "node:events";
import { processAlert, type JobResult, type PipelineConfig, type Prover, type Step, type TellerChain } from "./pipeline";
import { errMsg } from "./err";

export interface Job extends JobResult {
  id: string;
  receivedAt: number;
  /** Set by the caller (e.g. the TestBank demo) to link a job to a deal before matching. */
  hint?: { dealId?: string; tampered?: boolean };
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

  constructor(
    private readonly cfg: PipelineConfig,
    private readonly chain: TellerChain & { heartbeat?(adId: number): Promise<string> },
    private readonly prover: Prover,
    private readonly log: (msg: string, data?: Record<string, unknown>) => void = () => {},
  ) {
    super();
  }

  /** Queues an alert. Returns the job id immediately; follow progress with job(id) or "step" events. */
  submit(eml: string, hint?: Job["hint"]): string {
    const id = `${Date.now().toString(36)}-${(this.seq++).toString(36)}`;
    const job: Job = { id, receivedAt: Date.now(), outcome: "held", dealId: hint?.dealId ?? null, tx: null, steps: [], ...(hint ? { hint } : {}) };
    this.jobs.set(id, job);
    this.metrics.alerts++;
    this.queue = this.queue.then(async () => {
      const res = await processAlert(eml, { ...this.cfg, seen: this.cfg.seen ?? this.seen }, this.chain, this.prover, (s: Step) => {
        job.steps.push(s);
        if (s.step === "matched") job.dealId = s.dealId;
        this.emit("step", id, s);
      });
      Object.assign(job, { outcome: res.outcome, tx: res.tx, dealId: res.dealId ?? job.dealId, steps: res.steps, ...(res.order ? { order: res.order } : {}) });
      this.metrics[res.outcome]++;
      const proved = res.steps.find((s) => s.step === "proved");
      if (proved && proved.step === "proved") this.metrics.proveMsTotal += proved.proveMs + proved.witnessMs;
      const last = res.steps[res.steps.length - 1];
      if (res.outcome === "failed" && last && "reason" in last) this.metrics.lastError = last.reason ?? null;
      // Structured log: outcome and ids only, never email content.
      this.log("alert processed", { job: id, outcome: res.outcome, deal: res.dealId, ...(res.order ? { platform: res.order.platform, order: res.order.orderId } : {}), tx: res.tx });
      this.emit("done", id, job);
    }).catch((e) => {
      // Say so on the job: a payer waiting on it must see a failure, not silence.
      const step: Step = { step: "failed", at: Date.now(), reason: `couldn't reach Stellar: ${errMsg(e, 200)}` };
      job.outcome = "failed";
      job.steps.push(step);
      this.metrics.failed++;
      this.metrics.lastError = step.reason;
      this.log("queue error", { job: id, error: errMsg(e) });
      this.emit("step", id, step);
      this.emit("done", id, job);
    });
    // Keep the job map bounded.
    if (this.jobs.size > 500) this.jobs.delete(this.jobs.keys().next().value!);
    return id;
  }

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

  stop() { if (this.timer) clearInterval(this.timer); if (this.flagTimer) clearInterval(this.flagTimer); }
}
