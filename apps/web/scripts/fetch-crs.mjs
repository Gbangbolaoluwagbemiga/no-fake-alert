#!/usr/bin/env node
// Puts the proving parameters (CRS) the in-browser prover needs into public/crs, so the site serves
// them itself instead of each visitor's browser depending on Aztec's CDN at proving time.
//
// The byte ranges bb.js 6.1.0 requests in the browser: BN254 G1 for 2^20 points (32 B each,
// compressed; GTBank's body circuit needs 2^20, TestBank's 2^19 uses the first half), G2, and Grumpkin G1 for 2^15 points (64 B each). These are Aztec's public setup
// parameters (no secrets). Each file must match the SHA-256 pinned below, or the build fails.
// Runs before `next build` and `next dev`; a file already present with the right hash is kept.
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const OUT = join(dirname(fileURLToPath(import.meta.url)), "..", "public", "crs");
const HOSTS = ["https://crs.aztec-labs.com", "https://crs.aztec-cdn.foundation"];
const FILES = [
  { name: "g1_compressed.dat", bytes: 2 ** 20 * 32, sha256: "f767d001dd244d42bb3863f0edc7644356ba33c662fe4fe6fb98793f8b918bd4" },
  { name: "g2.dat", bytes: 128, sha256: "01797bfc4de5a96f0e516a9ea4537d18786dc30cb991aca4274c95822b69c32f" },
  { name: "grumpkin_g1_v2.dat", bytes: 2 ** 15 * 64, sha256: "72b8cdad9da82b666987e5fe6f5a0804e3a9b5ba750aa5d451b514442fe157b2" },
];

const sha = (b) => createHash("sha256").update(b).digest("hex");

async function download(f) {
  let last;
  for (const host of HOSTS) {
    try {
      const r = await fetch(`${host}/${f.name}`, { headers: { Range: `bytes=0-${f.bytes - 1}` }, signal: AbortSignal.timeout(120_000) });
      if (!r.ok) throw new Error(`HTTP ${r.status}`);
      const b = Buffer.from(await r.arrayBuffer()).subarray(0, f.bytes);
      if (b.length !== f.bytes) throw new Error(`${b.length} bytes, expected ${f.bytes}`);
      if (sha(b) !== f.sha256) throw new Error(`SHA-256 mismatch`);
      return b;
    } catch (e) {
      last = new Error(`${host}/${f.name}: ${e.message}`);
    }
  }
  throw last;
}

mkdirSync(OUT, { recursive: true });
for (const f of FILES) {
  const path = join(OUT, f.name);
  if (existsSync(path) && sha(readFileSync(path)) === f.sha256) continue;
  writeFileSync(path, await download(f));
  console.log(`crs: ${f.name} (${f.bytes} bytes, sha256 ok)`);
}
