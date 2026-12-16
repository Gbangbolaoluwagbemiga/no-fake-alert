"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { ProveMessage } from "@/workers/prove.worker";

export type ProverState =
  | { status: "idle" }
  | { status: "running"; stage: "loading" | "parsing" | "witness" | "proving"; startedAt: number; facts?: Extract<ProveMessage, { type: "facts" }> }
  | { status: "done"; result: Extract<ProveMessage, { type: "done" }>; facts?: Extract<ProveMessage, { type: "facts" }>; totalMs: number }
  | { status: "error"; message: string };

/** Proves a TestBank alert in a Web Worker. The email is posted to the worker and never sent anywhere. */
export function useProver() {
  const worker = useRef<Worker | null>(null);
  const [state, setState] = useState<ProverState>({ status: "idle" });

  useEffect(() => () => worker.current?.terminate(), []);

  const prove = useCallback((eml: string, salts: { to: bigint; name: bigint }, kind: "credit" | "debit" = "credit") => {
    worker.current?.terminate();
    const w = new Worker(new URL("../workers/prove.worker.ts", import.meta.url), { type: "module" });
    worker.current = w;
    const started = performance.now();
    let facts: Extract<ProveMessage, { type: "facts" }> | undefined;
    setState({ status: "running", stage: "loading", startedAt: started });
    return new Promise<Extract<ProveMessage, { type: "done" }>>((resolve, reject) => {
      w.onmessage = (e: MessageEvent<ProveMessage>) => {
        const m = e.data;
        if (m.type === "stage") setState({ status: "running", stage: m.stage, startedAt: started, ...(facts ? { facts } : {}) });
        else if (m.type === "facts") { facts = m; setState((s) => (s.status === "running" ? { ...s, facts: m } : s)); }
        else if (m.type === "done") { setState({ status: "done", result: m, ...(facts ? { facts } : {}), totalMs: performance.now() - started }); w.terminate(); resolve(m); }
        else { setState({ status: "error", message: m.message }); w.terminate(); reject(new Error(m.message)); }
      };
      w.onerror = (e) => { setState({ status: "error", message: e.message || "The prover crashed. Try a desktop browser." }); reject(new Error(e.message)); };
      w.postMessage({ eml, kind, salts: { to: salts.to.toString(), name: salts.name.toString() } });
    });
  }, []);

  const reset = useCallback(() => { worker.current?.terminate(); setState({ status: "idle" }); }, []);
  return { state, prove, reset };
}
