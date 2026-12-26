"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { ProveMessage, ProverBank } from "@/workers/prove.worker";

export type ProverState =
  | { status: "idle" }
  | { status: "running"; stage: "loading" | "parsing" | "witness" | "proving"; startedAt: number; facts?: Extract<ProveMessage, { type: "facts" }> }
  | { status: "done"; result: Extract<ProveMessage, { type: "done" }>; facts?: Extract<ProveMessage, { type: "facts" }>; totalMs: number }
  | { status: "error"; message: string };

/** A proof that hasn't finished by now never will: a low-end phone takes about two minutes. */
export const PROVE_TIMEOUT_MS = 6 * 60_000;

/**
 * Proves a bank alert in a Web Worker. The email is posted to the worker and never sent anywhere.
 * Every call settles: done, an error, a timeout, or "cancelled" when a newer proof, reset or
 * unmount stops the worker, so a caller's spinner can never hang forever.
 */
export function useProver() {
  const worker = useRef<Worker | null>(null);
  const cancel = useRef<((why: string) => void) | null>(null);
  const [state, setState] = useState<ProverState>({ status: "idle" });

  useEffect(() => () => cancel.current?.("The page closed before the proof finished."), []);

  const prove = useCallback((eml: string, salts: { to: bigint; name: bigint }, kind: "credit" | "debit" = "credit", bank: ProverBank = "TESTBANK", key?: string) => {
    cancel.current?.("A newer proof replaced this one.");
    const w = new Worker(new URL("../workers/prove.worker.ts", import.meta.url), { type: "module" });
    worker.current = w;
    const started = performance.now();
    let facts: Extract<ProveMessage, { type: "facts" }> | undefined;
    setState({ status: "running", stage: "loading", startedAt: started });
    return new Promise<Extract<ProveMessage, { type: "done" }>>((resolve, reject) => {
      let settled = false;
      const finish = (err: string | null, m?: Extract<ProveMessage, { type: "done" }>) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        w.terminate();
        if (worker.current === w) { worker.current = null; cancel.current = null; }
        if (err === null && m) { setState({ status: "done", result: m, ...(facts ? { facts } : {}), totalMs: performance.now() - started }); resolve(m); }
        else { setState({ status: "error", message: err! }); reject(new Error(err!)); }
      };
      const timer = setTimeout(() => finish("The proof took too long on this device. Try again, or use a desktop browser."), PROVE_TIMEOUT_MS);
      cancel.current = (why) => finish(why);
      w.onmessage = (e: MessageEvent<ProveMessage>) => {
        const m = e.data;
        if (m.type === "stage") setState({ status: "running", stage: m.stage, startedAt: started, ...(facts ? { facts } : {}) });
        else if (m.type === "facts") { facts = m; setState((s) => (s.status === "running" ? { ...s, facts: m } : s)); }
        else if (m.type === "done") finish(null, m);
        else finish(m.message);
      };
      w.onerror = (e) => finish(e.message || "The prover crashed. Try a desktop browser.");
      w.onmessageerror = () => finish("The prover sent back a message this browser couldn't read.");
      w.postMessage({ eml, kind, bank, ...(key ? { key } : {}), salts: { to: salts.to.toString(), name: salts.name.toString() } });
    });
  }, []);

  const reset = useCallback(() => { cancel.current?.("Cancelled."); setState({ status: "idle" }); }, []);
  return { state, prove, reset };
}
