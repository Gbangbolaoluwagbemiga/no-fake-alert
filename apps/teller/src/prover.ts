import { proveNative, proveWasm } from "@nofakealert/prover";
import type { Prover } from "./pipeline";

/**
 * Native bb proving (seconds). Inputs and witness live in a temp dir that is deleted after.
 * If the native binary fails (missing, wrong libc, killed), Teller falls back to bb.js so a
 * deployment quirk never blocks a release; the log says which path was used.
 */
export const nativeProver = (bbPath?: string, log: (m: string, d?: Record<string, unknown>) => void = () => {}): Prover => ({
  async prove(circuit, inputs) {
    try {
      return await proveNative(circuit, inputs, bbPath);
    } catch (e) {
      log("native prover failed; using bb.js", { error: (e as Error).message.slice(0, 300) });
      return proveWasm(circuit, inputs);
    }
  },
});
