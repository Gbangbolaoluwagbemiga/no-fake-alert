import { EventEmitter } from "node:events";
import { processAlert, type JobResult, type PipelineConfig, type Prover, type Step, type TellerChain } from "./pipeline";

export interface Job extends JobResult {
  id: string;
  receivedAt: number;
  /** Set by the caller (e.g. the TestBank demo) to link a job to a deal before matching. */
  hint?: { dealId?: string; tampered?: boolean };
}

export interface Metrics {
  alerts: number;
  released: number;
  rejected: number;
  held: number;
  failed: number;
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
  readonly metrics: Metrics = { alerts: 0, released: 0, rejected: 0, held: 0, failed: 0, proveMsTotal: 0, lastHeartbeat: null, lastError: null };
  private queue: Promise<unknown> = Promise.resolve();
  private seq = 0;
  private timer: NodeJS.Timeout | null = null;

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
      const res = await processAlert(eml, this.cfg, this.chain, this.prover, (s: Step) => {
        job.steps.push(s);
        if (s.step === "matched") job.dealId = s.dealId;
        this.emit("step", id, s);
      });
      Object.assign(job, { outcome: res.outcome, tx: res.tx, dealId: res.dealId ?? job.dealId, steps: res.steps });
      this.metrics[res.outcome]++;
      const proved = res.steps.find((s) => s.step === "proved");
      if (proved && proved.step === "proved") this.metrics.proveMsTotal += proved.proveMs + proved.witnessMs;
      const last = res.steps[res.steps.length - 1];
      if (res.outcome === "failed" && last && "reason" in last) this.metrics.lastError = last.reason ?? null;
      // Structured log: outcome and ids only, never email content.
      this.log("alert processed", { job: id, outcome: res.outcome, deal: res.dealId, tx: res.tx });
      this.emit("done", id, job);
    }).catch((e) => this.log("queue error", { error: String(e) }));
    // Keep the job map bounded.
    if (this.jobs.size > 500) this.jobs.delete(this.jobs.keys().next().value!);
    return id;
  }

  job(id: string) { return this.jobs.get(id); }
  jobsForDeal(dealId: string) { return [...this.jobs.values()].filter((j) => j.dealId === dealId); }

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

  startHeartbeat(adIds: () => number[], everySecs = 600) {
    const beat = async () => { for (const id of adIds()) await this.heartbeat(id); };
    void beat();
    this.timer = setInterval(beat, everySecs * 1000);
  }

  stop() { if (this.timer) clearInterval(this.timer); }
}
