import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { Keypair } from "@stellar/stellar-sdk";

export interface DeskKeys {
  DEMO_MERCHANT_SECRET: string;
  TELLER_SECRET: string;
}

/**
 * Testnet keys for a local run, so `docker compose up` needs no secrets: generated once,
 * kept in a file only the owner can read (mode 600, inside a docker volume or a gitignored
 * folder) and reused on restart so the local desk keeps its ad. Values are never logged.
 * Friendbot funds them, and the desk buys its testnet USDC on the DEX.
 */
export function localDeskKeys(file: string): { keys: DeskKeys; created: boolean } {
  if (existsSync(file)) {
    const keys = JSON.parse(readFileSync(file, "utf8")) as DeskKeys;
    for (const k of [keys.DEMO_MERCHANT_SECRET, keys.TELLER_SECRET]) {
      if (!/^S[A-Z2-7]{55}$/.test(k ?? "")) throw new Error(`${file} is not a valid key file; delete it to regenerate`);
    }
    return { keys, created: false };
  }
  const keys: DeskKeys = { DEMO_MERCHANT_SECRET: Keypair.random().secret(), TELLER_SECRET: Keypair.random().secret() };
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, JSON.stringify(keys), { mode: 0o600 });
  chmodSync(file, 0o600);
  return { keys, created: true };
}
