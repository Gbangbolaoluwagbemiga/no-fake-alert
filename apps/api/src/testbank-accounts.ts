import { createHash, randomBytes } from "node:crypto";

/**
 * TestBank accounts: the fictional bank now behaves like a bank. A visitor opens an account,
 * tops it up with test naira from a faucet, and a payment debits that balance before TestBank
 * emails the payee its DKIM-signed credit alert. No balance, no transfer, no alert.
 *
 * This makes the demo honest about the payment step: nobody gets a "payment received" alert
 * for naira they never sent from their TestBank account. It is still a demo bank: anyone can
 * top up test naira, so a TestBank alert never proves a real payment (receipts say so). Real
 * money is proven only with real banks (GTBank, docs/EVIDENCE.md).
 *
 * The account is identified by a random token the browser keeps; only its SHA-256 is stored,
 * so the store can't be used to spend from anyone's account.
 */

export const FAUCET_KOBO = 200_000_00n; // ₦200,000 per top-up
export const MAX_BALANCE_KOBO = 1_000_000_00n; // ₦1,000,000: top-ups stop here
const HISTORY = 20;

export interface TbTx { at: number; kind: "faucet" | "transfer"; amountKobo: string; memo: string; balanceKobo: string }
export interface TbAccount { number: string; name: string; balanceKobo: string; opened: number; txs: TbTx[] }
export interface Kv { getKv(k: string): Promise<string | null>; setKv(k: string, v: string): Promise<void> }

export class TestbankError extends Error {
  constructor(message: string, readonly status: 400 | 402 | 404 | 409 = 400) { super(message); }
}

const naira = (kobo: bigint) => `₦${(Number(kobo) / 100).toLocaleString("en-NG", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

export function testbankAccounts(kv: Kv, now = () => Date.now()) {
  const key = (token: string) => `tb.acct.${createHash("sha256").update(token).digest("hex")}`;
  // One API instance serves the demo, so a per-account queue makes debits atomic.
  const queues = new Map<string, Promise<unknown>>();
  const serial = <T>(k: string, fn: () => Promise<T>): Promise<T> => {
    const run = (queues.get(k) ?? Promise.resolve()).then(fn, fn);
    queues.set(k, run.catch(() => undefined));
    return run;
  };

  const load = async (token: string): Promise<TbAccount> => {
    if (!/^[0-9a-f]{48}$/.test(token)) throw new TestbankError("Open a TestBank account first.", 404);
    const raw = await kv.getKv(key(token));
    if (!raw) throw new TestbankError("That TestBank account doesn't exist. Open a new one.", 404);
    return JSON.parse(raw) as TbAccount;
  };
  const save = (token: string, a: TbAccount) => kv.setKv(key(token), JSON.stringify(a));
  const push = (a: TbAccount, tx: Omit<TbTx, "at" | "balanceKobo">) => {
    a.txs = [{ ...tx, at: now(), balanceKobo: a.balanceKobo }, ...a.txs].slice(0, HISTORY);
  };

  return {
    /** A new, empty account. The token is returned once; the browser keeps it. */
    async open(name = "TESTBANK CUSTOMER"): Promise<{ token: string; account: TbAccount }> {
      const token = randomBytes(24).toString("hex");
      const account: TbAccount = { number: `30${randomBytes(4).readUInt32BE() % 100_000_000}`.padEnd(10, "0"), name, balanceKobo: "0", opened: now(), txs: [] };
      await save(token, account);
      return { token, account };
    },

    get: load,

    /** Adds test naira, up to MAX_BALANCE_KOBO. */
    faucet(token: string): Promise<TbAccount> {
      return serial(token, async () => {
        const a = await load(token);
        const bal = BigInt(a.balanceKobo);
        if (bal >= MAX_BALANCE_KOBO) throw new TestbankError(`Your TestBank balance is already ${naira(bal)}, the most the faucet tops up to.`, 409);
        const add = MAX_BALANCE_KOBO - bal < FAUCET_KOBO ? MAX_BALANCE_KOBO - bal : FAUCET_KOBO;
        a.balanceKobo = (bal + add).toString();
        push(a, { kind: "faucet", amountKobo: add.toString(), memo: "Test naira from the TestBank faucet" });
        await save(token, a);
        return a;
      });
    },

    /**
     * A transfer: checks the balance, runs `deliver` (which emails the payee its alert), and
     * debits only once delivery succeeded, so a failed transfer costs nothing.
     */
    transfer<T>(token: string, amountKobo: bigint, memo: string, deliver: (a: TbAccount) => Promise<T> | T): Promise<{ account: TbAccount; result: T }> {
      return serial(token, async () => {
        if (amountKobo <= 0n) throw new TestbankError("The amount must be more than zero.");
        const a = await load(token);
        const bal = BigInt(a.balanceKobo);
        if (bal < amountKobo) throw new TestbankError(`Insufficient funds: your TestBank balance is ${naira(bal)} and this transfer is ${naira(amountKobo)}. Get test naira first.`, 402);
        const result = await deliver(a);
        a.balanceKobo = (bal - amountKobo).toString();
        push(a, { kind: "transfer", amountKobo: (-amountKobo).toString(), memo });
        await save(token, a);
        return { account: a, result };
      });
    },
  };
}
export type TestbankAccounts = ReturnType<typeof testbankAccounts>;
