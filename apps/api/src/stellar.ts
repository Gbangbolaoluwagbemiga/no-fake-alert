import { Asset, BASE_FEE, Contract, Horizon, Keypair, Operation, TransactionBuilder, nativeToScVal, rpc } from "@stellar/stellar-sdk";
import type { NfaNetwork } from "@nofakealert/sdk";
import { retrying, serial, submit } from "./serial";
import { sendWithFeeBumpFallback } from "@nofakealert/sdk";

/** Circle's testnet USDC (D-011). */
export const USDC = new Asset("USDC", "GBBD47IF6LWK7P7MDEVSCWR7DPUWV3NY3DTQEVFL4NAT4AQH3ZLLFLA5");
/** Circle's testnet EURC (issuer home domain circle.com). */
export const EURC = new Asset("EURC", "GB3Q6QDZYTHWT7E5PVS3W7FUT5GVAFC5KSZFFLPU25GO7VTC3NM2ZTVO");
export const UNIT = 10_000_000n;

export function stellarOps(net: NfaNetwork) {
  const horizon = new Horizon.Server(net.horizonUrl);
  const soroban = new rpc.Server(net.rpcUrl);

  async function exists(pub: string) {
    try { await horizon.loadAccount(pub); return true; } catch { return false; }
  }

  function classic(kp: Keypair, ops: ReturnType<typeof Operation.payment>[]) {
    return serial(kp.publicKey(), () => retrying(async () => {
      const acct = await horizon.loadAccount(kp.publicKey());
      const tx = new TransactionBuilder(acct, { fee: BASE_FEE, networkPassphrase: net.networkPassphrase }).setTimeout(60);
      ops.forEach((o) => tx.addOperation(o));
      const built = tx.build();
      built.sign(kp);
      const res = await horizon.submitTransaction(built);
      return res.hash;
    }));
  }

  return {
    horizon,
    soroban,
    exists,
    /** Testnet only: creates and funds an account with friendbot if it doesn't exist. */
    async ensureFunded(pub: string) {
      if (await exists(pub)) return false;
      const r = await fetch(`https://friendbot.stellar.org/?addr=${pub}`);
      if (!r.ok && !(await exists(pub))) throw new Error(`friendbot failed: ${r.status}`);
      return true;
    },
    /**
     * Testnet only: keeps `pub` above `minXlm` by funding a fresh account with friendbot and
     * merging it into `pub` (+~10,000 XLM). Needed since testnet rent rose (Dec 2026): one
     * order or deal now costs hundreds of testnet XLM. Merging needs only the fresh account's
     * signature, so this never touches `pub`'s key. Returns true if it topped up.
     */
    async topUp(pub: string, minXlm = 4_000): Promise<boolean> {
      if (net.name !== "testnet") return false;
      const a = await horizon.loadAccount(pub).catch(() => null);
      if (!a) return false;
      if (Number(a.balances.find((b) => b.asset_type === "native")?.balance ?? 0) >= minXlm) return false;
      const fresh = Keypair.random();
      const r = await fetch(`https://friendbot.stellar.org/?addr=${fresh.publicKey()}`);
      if (!r.ok) throw new Error(`friendbot failed: ${r.status}`);
      await classic(fresh, [Operation.accountMerge({ destination: pub }) as unknown as ReturnType<typeof Operation.payment>]);
      return true;
    },
    async xlmBalance(pub: string) {
      const a = await horizon.loadAccount(pub);
      return Number(a.balances.find((b) => b.asset_type === "native")?.balance ?? 0);
    },
    async usdcBalance(pub: string): Promise<bigint> {
      const a = await horizon.loadAccount(pub);
      const b = a.balances.find((x) => "asset_code" in x && x.asset_code === "USDC" && x.asset_issuer === USDC.getIssuer());
      return b ? BigInt(Math.round(Number(b.balance) * 1e7)) : -1n;
    },
    async ensureUsdcTrustline(kp: Keypair) {
      const a = await horizon.loadAccount(kp.publicKey());
      if (a.balances.some((x) => "asset_code" in x && x.asset_code === "USDC" && x.asset_issuer === USDC.getIssuer())) return null;
      return classic(kp, [Operation.changeTrust({ asset: USDC })]);
    },
    /** Buys testnet USDC on the DEX with XLM (path payment to self). */
    async buyUsdc(kp: Keypair, sendXlm: number, minUsdc: number) {
      return classic(kp, [Operation.pathPaymentStrictSend({
        sendAsset: Asset.native(), sendAmount: sendXlm.toFixed(7), destination: kp.publicKey(), destAsset: USDC, destMin: minUsdc.toFixed(7), path: [],
      })]);
    },
    /** Balance of a classic asset in stroops; -1 without a trustline. */
    async assetBalance(pub: string, asset: Asset): Promise<bigint> {
      const a = await horizon.loadAccount(pub);
      const b = a.balances.find((x) => "asset_code" in x && x.asset_code === asset.getCode() && x.asset_issuer === asset.getIssuer());
      return b ? BigInt(Math.round(Number(b.balance) * 1e7)) : -1n;
    },
    async ensureTrustline(kp: Keypair, asset: Asset) {
      const a = await horizon.loadAccount(kp.publicKey());
      if (a.balances.some((x) => "asset_code" in x && x.asset_code === asset.getCode() && x.asset_issuer === asset.getIssuer())) return null;
      return classic(kp, [Operation.changeTrust({ asset })]);
    },
    /** SAC transfer, which works for G- and C-addresses (passkey smart accounts need no trustline). */
    sacTransfer(kp: Keypair, token: string, to: string, amount: bigint) {
      return serial(kp.publicKey(), () => retrying(async () => {
        const acct = await soroban.getAccount(kp.publicKey());
        const op = new Contract(token).call("transfer",
          nativeToScVal(kp.publicKey(), { type: "address" }), nativeToScVal(to, { type: "address" }), nativeToScVal(amount, { type: "i128" }));
        const tx = new TransactionBuilder(acct, { fee: BASE_FEE, networkPassphrase: net.networkPassphrase }).addOperation(op).setTimeout(60).build();
        const prepared = await soroban.prepareTransaction(tx);
        prepared.sign(kp);
        const sent = await soroban.sendTransaction(prepared);
        if (sent.status === "TRY_AGAIN_LATER") throw new Error("TRY_AGAIN_LATER");
        if (sent.status === "ERROR") throw new Error(`transfer rejected by the network: ${String(sent.errorResult?.result?.type ?? "unknown")}`);
        for (let i = 0; i < 30; i++) {
          const r = await soroban.getTransaction(sent.hash);
          if (r.status === "SUCCESS") return sent.hash;
          if (r.status === "FAILED") throw new Error("transfer failed on-chain");
          await new Promise((ok) => setTimeout(ok, 1000));
        }
      throw new Error("transfer not confirmed in time");
      }));
    },
    serial,
    /**
     * Builds and sends one contract call for `account`, in the account's queue (serial.ts). A
     * call whose fee is above a transaction's uint32 field (testnet rent, Dec 2026) is resent as
     * a fee-bump paid by the same account (packages/sdk/src/feebump.ts).
     */
    submit<T>(account: string, build: () => Promise<{ signAndSend(): Promise<T> }>): Promise<T> {
      return submit(account, build, (b) => sendWithFeeBumpFallback(net, b));
    },
  };
}

export type StellarOps = ReturnType<typeof stellarOps>;
