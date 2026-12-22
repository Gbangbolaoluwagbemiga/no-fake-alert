import { DEAL_STATE_LABEL, decodeReference, formatAsset, formatDuration, formatNaira, stateName, type DealView } from "@nofakealert/sdk";
import type { Job, Metrics } from "./teller";

/**
 * Teller's chat surface (Telegram, WhatsApp): notifications, merchant commands, buyer deal
 * status and free-form questions answered by an LLM.
 *
 * The money path is not here. This module gets a READ-ONLY view of the chain and Teller's
 * metrics; it has no signer, no writer and no way to submit an alert. A chat message, or an
 * email quoted back by the LLM, can therefore never release, flag or pay anything (T21).
 * Actions that need the merchant's key (pause, resume, approve a held trade) reply with a
 * link to the dashboard, where the merchant signs with their passkey.
 */

/** What chat may read. Deliberately no write methods: see the T21 tests. */
export interface ChatReadModel {
  merchant: string;
  metrics(): Metrics;
  recentJobs(): Job[];
  deal(id: bigint): Promise<DealView>;
  merchantDeals(): Promise<DealView[]>;
  reputation(): Promise<{ verified_trades: number; volume: bigint; disputes: number; disputes_lost: number; release_secs_total: bigint }>;
}

/** Answers a free-form question from a read-only context snapshot. Returns plain text only. */
export interface Assistant {
  answer(question: string, context: string): Promise<string>;
}

export interface ChatConfig {
  /** The merchant's own chat; only it may use merchant commands. */
  merchantChatId: string;
  dashboardUrl: string;
  explorerTx: (hash: string) => string;
}

const HELP = [
  "Teller commands:",
  "/today - today's trades and earnings",
  "/deal <id> - status of a deal (anyone)",
  "/status - Teller health: alerts, proofs, heartbeat",
  "/earnings - reputation and volume",
  "/pause, /resume, /approve <id> - opens your dashboard to sign with your passkey",
  "Send an alert: forward the bank's .eml file (opt-in: TELEGRAM_ACCEPT_EML). Screenshots can't be proven.",
  "Or just ask a question.",
].join("\n");

const short = (s: string) => `${s.slice(0, 4)}…${s.slice(-4)}`;

export function dealLine(d: DealView): string {
  const ref = decodeReference(d.reference) ?? "-";
  return `#${d.id} ${DEAL_STATE_LABEL[stateName(d.state)]} · ${formatAsset(d.amount)} USDC · ${formatNaira(d.naira_kobo)} · ref ${ref}`;
}

/** The message sent to the merchant when Teller finishes an alert. Never contains email text. */
export function jobNotification(job: Job, explorerTx: (h: string) => string): string {
  const order = job.order ? `order ${job.order.orderId.slice(0, 8)}… on platform ${job.order.platform.slice(0, 6)}…` : undefined;
  const subject = job.dealId ? `deal #${job.dealId}` : order ?? "this alert (no matching deal or order)";
  const last = job.steps[job.steps.length - 1];
  const reason = plainReason((last && "reason" in last ? last.reason : "") ?? "");
  switch (job.outcome) {
    case "released": {
      const proved = job.steps.find((s) => s.step === "proved");
      const secs = proved && proved.step === "proved" ? ` (proof ${((proved.proveMs + proved.witnessMs) / 1000).toFixed(1)}s)` : "";
      return `✅ Payment proven and released: ${subject}${secs}\n${job.tx ? explorerTx(job.tx) : ""}`.trim();
    }
    case "verified":
      return `✅ Payment proven for ${order ?? "a platform order"}. The platform can release now.\n${job.tx ? explorerTx(job.tx) : ""}`.trim();
    case "rejected":
      if (reason.startsWith("already used")) return `ℹ️ ${subject === "this alert (no matching deal or order)" ? "This alert" : subject} was already used to prove a payment on-chain. Each bank email works once, so nothing new happened.`;
      return `🚫 Alert rejected for ${subject}: ${reason}\nNothing was released. If someone sent you this alert, it is not genuine.`;
    case "held":
      return `⏸ Alert held for your review (${subject}): ${reason}\nOpen your dashboard to decide.`;
    default:
      return `⚠️ Teller couldn't finish ${subject}: ${reason}\nIt will not retry this alert by itself.`;
  }
}

/**
 * Merchants read these on a phone: raw RPC and toolchain errors become a sentence they can act on.
 * Unknown reasons pass through unchanged, so nothing is hidden.
 */
export function plainReason(reason: string): string {
  if (/exceeds the maximum uint32 value/i.test(reason)) return "the network fee was above what one transaction can carry (testnet storage rent spike). Update Teller; newer versions pay it with a fee-bump.";
  if (/bb prove failed \(exit ENOENT\)|spawn .*bb ENOENT/i.test(reason)) return "the prover (bb) wasn't found on this machine. Set BB_PATH in Teller's .env.";
  return reason;
}

/** A compact, email-free context for the assistant: numbers and deal states only. */
export async function contextSnapshot(m: ChatReadModel): Promise<string> {
  const metrics = m.metrics();
  const deals = (await m.merchantDeals()).slice(0, 15).map(dealLine);
  return [
    `Merchant ${short(m.merchant)}.`,
    `Teller: ${metrics.alerts} alerts, ${metrics.released} released, ${metrics.verified} platform orders verified, ${metrics.rejected} rejected, ${metrics.held} held, ${metrics.failed} failed, ${metrics.flags} auto-flags.`,
    `Last heartbeat: ${metrics.lastHeartbeat ? new Date(metrics.lastHeartbeat.at).toISOString() : "none yet"}.`,
    "Recent deals:",
    ...(deals.length ? deals : ["(none)"]),
  ].join("\n");
}

/**
 * Routes one chat message to a reply. Pure apart from reads: easy to test, and the reply is
 * the only effect. Free text goes to the assistant, whose reply is returned verbatim and
 * never parsed as a command.
 */
export async function handleMessage(text: string, chatId: string, m: ChatReadModel, cfg: ChatConfig, assistant: Assistant | null): Promise<string> {
  const isMerchant = chatId === cfg.merchantChatId;
  const [cmd, ...args] = text.trim().split(/\s+/);
  const command = cmd?.startsWith("/") ? cmd.slice(1).split("@")[0]!.toLowerCase() : null;

  if (command === "start" || command === "help") return HELP;

  if (command === "deal") {
    if (!args[0] || !/^\d+$/.test(args[0])) return "Usage: /deal <id>";
    try {
      return dealLine(await m.deal(BigInt(args[0])));
    } catch {
      return `Deal ${args[0]} doesn't exist.`;
    }
  }

  if (command && !isMerchant) return "That command is for the merchant who runs this Teller. Anyone can use /deal <id>.";

  switch (command) {
    case "status": {
      const x = m.metrics();
      const proven = x.released + x.verified;
      const avg = proven ? ` · avg proof ${(x.proveMsTotal / proven / 1000).toFixed(1)}s` : "";
      const hb = x.lastHeartbeat ? `${formatDuration(Math.floor((Date.now() - x.lastHeartbeat.at) / 1000))} ago` : "not yet";
      return `Teller is running. Alerts ${x.alerts} · released ${x.released} · platform orders ${x.verified} · rejected ${x.rejected} · held ${x.held} · failed ${x.failed}${avg}\nHeartbeat ${hb}${x.lastError ? `\nLast error: ${x.lastError}` : ""}`;
    }
    case "today": {
      const since = BigInt(Math.floor(Date.now() / 1000) - 86_400);
      const deals = (await m.merchantDeals()).filter((d) => d.created_at >= since);
      if (!deals.length) return "No trades in the last 24 hours.";
      const released = deals.filter((d) => d.state === 3);
      const usdc = released.reduce((a, d) => a + d.amount, 0n);
      const naira = released.reduce((a, d) => a + d.naira_kobo, 0n);
      return [`Last 24h: ${deals.length} deals, ${released.length} released (${formatAsset(usdc)} USDC for ${formatNaira(naira)}).`, ...deals.slice(0, 10).map(dealLine)].join("\n");
    }
    case "earnings": {
      const r = await m.reputation();
      const avg = r.verified_trades ? formatDuration(Number(r.release_secs_total) / r.verified_trades) : "-";
      return `Proof-verified trades: ${r.verified_trades} · volume ${formatAsset(r.volume)} USDC · avg release ${avg}\nDisputes ${r.disputes} (lost ${r.disputes_lost})`;
    }
    case "pause":
    case "resume":
      return `Pausing and resuming ads needs your merchant key, which Teller never holds. Sign it here: ${cfg.dashboardUrl}`;
    case "approve":
      return `Approving a held trade releases USDC, so only you can do it, with your passkey: ${cfg.dashboardUrl}${args[0] ? `?deal=${args[0]}` : ""}`;
    case null:
      break;
    default:
      return `Unknown command /${command}.\n\n${HELP}`;
  }

  if (!assistant) return `I only understand commands here.\n\n${HELP}`;
  try {
    return await assistant.answer(text.slice(0, 1500), await contextSnapshot(m));
  } catch {
    return "I couldn't answer that right now. Try /status or /today.";
  }
}
