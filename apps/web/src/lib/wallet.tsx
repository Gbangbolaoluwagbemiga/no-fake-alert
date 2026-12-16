"use client";

import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import type { contract } from "@stellar/stellar-sdk";
import type { SmartAccountKit } from "smart-account-kit";
import { humanError } from "@nofakealert/sdk";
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
    // A passkey prompt left open or a stalled relayer must surface as an error, not a spinner.
    const res = await Promise.race([
      k.signAndSubmit(tx),
      new Promise<never>((_, rej) => setTimeout(() => rej(new Error("The transaction took too long to confirm. Check the deal page before trying again.")), SUBMIT_TIMEOUT_MS)),
    ]);
    if (!res.success) throw new Error(humanError(res.error, tx.options.contractId));
    return res.hash;
  }, [kit]);

  const value = useMemo(() => ({ status, address, create, connect, disconnect, submit }), [status, address, create, connect, disconnect, submit]);
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

/** Passkey prompt plus relayer submission plus inclusion; the relayer itself gives up at 60s. */
const SUBMIT_TIMEOUT_MS = 150_000;

export function useWallet() {
  const c = useContext(Ctx);
  if (!c) throw new Error("useWallet outside WalletProvider");
  return c;
}
