import { proveNative } from "@nofakealert/prover";
import type { Prover } from "./pipeline";

/** Native bb proving (seconds). Inputs and witness live in a temp dir that is deleted after. */
export const nativeProver = (bbPath?: string): Prover => ({
  prove: (circuit, inputs) => proveNative(circuit, inputs, bbPath),
});
