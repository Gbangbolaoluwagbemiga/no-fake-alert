"use client";

import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { Account, Address, BASE_FEE, Contract, Keypair, Operation, TransactionBuilder, rpc, xdr, type contract } from "@stellar/stellar-sdk";
import type { SmartAccountKit } from "smart-account-kit";
import { humanError, isFeeOverflow, whileBusy } from "@nofakealert/sdk";
import { NET, PASSKEY } from "./config";

type Status = "loading" | "disconnected" | "connecting" | "connected";

interface WalletCtx {
  status: Status;
  /** The smart account's contract address (C…). Holds USDC directly; no trustline needed. */
  address: string | null;
  create: (name: string) => Promise<void>;
  connect: () => Promise<void>;
  disconnect: () => Promise<void>;
  /** Passkey-signs the transaction's auth entries; SDF's relayer pays the fee. Returns the tx hash. */
  submit: <T>(tx: contract.AssembledTransaction<T>) => Promise<string>;
}

const Ctx = createContext<WalletCtx | null>(null);

async function loadKit(): Promise<SmartAccountKit> {
  const { SmartAccountKit, IndexedDBStorage } = await import("smart-account-kit");
  return new SmartAccountKit({
    rpcUrl: NET.rpcUrl,
    networkPassphrase: NET.networkPassphrase,
    accountWasmHash: PASSKEY.accountWasmHash,
    webauthnVerifierAddress: PASSKEY.webauthnVerifier,
    relayerUrl: PASSKEY.relayerUrl,
    storage: new IndexedDBStorage(),
    rpName: "No Fake Alert",
  });
}

export function WalletProvider({ children }: { children: ReactNode }) {
  const kitRef = useRef<SmartAccountKit | null>(null);
  const [status, setStatus] = useState<Status>("loading");
  const [address, setAddress] = useState<string | null>(null);

  const kit = useCallback(async () => (kitRef.current ??= await loadKit()), []);

  useEffect(() => {
    let live = true;
    (async () => {
      try {
        const k = await kit();
        const restored = await k.connectWallet();
        if (!live) return;
        setAddress(restored?.contractId ?? null);
        setStatus(restored ? "connected" : "disconnected");
      } catch {
        if (live) setStatus("disconnected");
      }
    })();
    return () => { live = false; };
  }, [kit]);

  const create = useCallback(async (name: string) => {
    setStatus("connecting");
    try {
      const k = await kit();
      const res = await k.createWallet("No Fake Alert", name || "NFA user", {
        autoSubmit: true,
        autoFund: true,
        nativeTokenContract: PASSKEY.nativeToken,
      });
      if (res.submitResult && !res.submitResult.success) throw new Error(res.submitResult.error.message);
      setAddress(res.contractId);
      setStatus("connected");
    } catch (e) {
      setStatus(address ? "connected" : "disconnected");
      throw new Error(humanError(e));
    }
  }, [kit, address]);

  const connect = useCallback(async () => {
    setStatus("connecting");
    try {
      const k = await kit();
      const res = await k.connectWallet({ prompt: true });
      setAddress(res?.contractId ?? null);
      setStatus(res ? "connected" : "disconnected");
    } catch (e) {
      setStatus("disconnected");
      throw new Error(humanError(e));
    }
  }, [kit]);

  const disconnect = useCallback(async () => {
    await (await kit()).disconnect();
    setAddress(null);
    setStatus("disconnected");
  }, [kit]);

  const submit = useCallback(async <T,>(tx: contract.AssembledTransaction<T>) => {
    const k = await kit();
    // Writes arrive unsimulated (lib/actions.ts). A call too costly for a uint32 fee can't be
    // assembled here, so it goes to our relayer as { func, auth } and is paid by fee-bump there.
    if (!tx.built) {
      try {
        await whileBusy(() => tx.simulate());
      } catch (e) {
        if (!isFeeOverflow(e) || !address) throw e;
        return withTimeout(relayFeeBumped(k, tx, address));
      }
    }
    // A passkey prompt left open or a stalled relayer must surface as an error, not a spinner.
    const res = await withTimeout(k.signAndSubmit(tx));
    if (!res.success) throw new Error(humanError(res.error, tx.options.contractId));
    return res.hash;
  }, [kit, address]);

  const value = useMemo(() => ({ status, address, create, connect, disconnect, submit }), [status, address, create, connect, disconnect, submit]);
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

/** Passkey prompt plus relayer submission plus inclusion; the relayer itself gives up at 60s. */
const SUBMIT_TIMEOUT_MS = 150_000;

const withTimeout = <T,>(p: Promise<T>) => Promise.race([
  p,
  new Promise<never>((_, rej) => setTimeout(() => rej(new Error("The transaction took too long to confirm. Check the deal page before trying again.")), SUBMIT_TIMEOUT_MS)),
]);

/**
 * The fee-bump route: simulate the call from a throwaway source (only to learn its auth
 * entries; the relayer pays), passkey-sign the wallet's own entries, and send { func, auth }
 * to our relayer, which pays the fee as a fee-bump transaction (apps/api/src/relayer.ts).
 */
async function relayFeeBumped<T>(k: SmartAccountKit, tx: contract.AssembledTransaction<T>, wallet: string): Promise<string> {
  const o = tx.options;
  const func = xdr.HostFunction.hostFunctionTypeInvokeContract(new xdr.InvokeContractArgs({
    contractAddress: new Contract(o.contractId).address().toScAddress(), functionName: o.method, args: o.args ?? [],
  }));
  const server = new rpc.Server(NET.rpcUrl);
  const draft = new TransactionBuilder(new Account(Keypair.random().publicKey(), "0"), { fee: BASE_FEE, networkPassphrase: NET.networkPassphrase })
    .addOperation(Operation.invokeHostFunction({ func, auth: [] })).setTimeout(60).build();
  const sim = await whileBusy(() => server.simulateTransaction(draft));
  if (!rpc.Api.isSimulationSuccess(sim)) throw new Error(humanError((sim as { error?: string }).error ?? "simulation failed", o.contractId));
  const auth: xdr.SorobanAuthorizationEntry[] = [];
  for (const entry of sim.result?.auth ?? []) {
    // Address credentials come in three shapes (protocol 26 added V2 and delegates), as the kit reads them.
    const c = entry.credentials as unknown as { type: string; address?: { address: xdr.ScAddress }; addressV2?: { address: xdr.ScAddress }; addressWithDelegates?: { addressCredentials: { address: xdr.ScAddress } } };
    const who = c.address?.address ?? c.addressV2?.address ?? c.addressWithDelegates?.addressCredentials.address;
    const mine = !!who && Address.fromScAddress(who).toString() === wallet;
    auth.push(mine ? ((await k.signAuthEntry(entry)) as xdr.SorobanAuthorizationEntry) : entry);
  }
  const r = await fetch(PASSKEY.relayerUrl, {
    method: "POST", headers: { "content-type": "application/json" },
    body: JSON.stringify({ func: func.toXDR("base64"), auth: auth.map((a) => a.toXDR("base64")) }),
  });
  const j = (await r.json().catch(() => ({}))) as { success?: boolean; message?: string; data?: { hash?: string } };
  if (!j.success || !j.data?.hash) throw new Error(j.message ?? "The fee sponsor refused the transaction.");
  return j.data.hash;
}

export function useWallet() {
  const c = useContext(Ctx);
  if (!c) throw new Error("useWallet outside WalletProvider");
  return c;
}
