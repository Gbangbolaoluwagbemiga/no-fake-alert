# @nofakealert/prover

Turns a bank alert `.eml` into the Noir circuit's inputs, and proves it.

- **Input generation** (`src/inputs.ts`):
  - normalises CRLF and Gmail "Show original" pastes;
  - picks the DKIM signature whose `d=` is the bank's, never a shared provider such as amazonses.com (T27);
  - rejects `l=` (T4);
  - canonicalises the signed headers;
  - lays out RSA limbs.
- **Commitments** (`src/hash.ts`): Poseidon2 hashes of the alert address, name and session ID, with the same packing as the circuit. Merchants put these on their ads.
- **Proving:**
  - `proveNative` (the `bb` CLI, Teller: about 2.3 s on an M-series Mac);
  - `proveWasm` (bb.js);
  - the browser entry `@nofakealert/prover/browser`, which the web app runs in a Web Worker (about 14 s).
- **Outputs** (`src/outputs.ts`): decodes the 14 public outputs in circuit order.

The email never leaves the device. The web e2e asserts that no request carries email bytes (T20).
Pinned to nargo 1.0.0 and bb 6.1.0 / `@aztec-foundation/bb.js` 6.1.0, producing zero-knowledge UltraHonk
proofs (`-t evm`, `UltraKeccakZKFlavor`), which the on-chain verifier is registered for ([docs/VERSIONS.md](../../docs/VERSIONS.md)).
