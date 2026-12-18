#!/usr/bin/env tsx
/**
 * nfa-mcp over stdio. Read-only unless NFA_MCP_WRITE=1 and NFA_MCP_SECRET (a testnet key) are set.
 * Logs go to stderr only (stdout is the MCP channel); secrets are never logged.
 */
import { join, resolve } from "node:path";
import { Keypair } from "@stellar/stellar-sdk";
import { basicNodeSigner } from "@stellar/stellar-sdk/contract";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { clients, openOrder, TESTNET } from "@nofakealert/sdk";
import { Buffer } from "node:buffer";
import { buildServer } from "./server";
import { DEFAULT_API_URL, liveReader } from "./live";
import type { Writer } from "./tools";

const root = resolve(import.meta.dirname, "../../..");
const sent = (s: { sendTransactionResponse?: { hash?: string }; getTransactionResponse?: { txHash?: string } }) => s.getTransactionResponse?.txHash ?? s.sendTransactionResponse?.hash ?? "";
const chunks = (b: Uint8Array) => { const out: Buffer[] = []; for (let i = 0; i < b.length; i += 32) out.push(Buffer.from(b.subarray(i, i + 32))); return out; };

let writer: Writer | null = null;
if (process.env.NFA_MCP_WRITE === "1") {
  const secret = process.env.NFA_MCP_SECRET ?? "";
  if (!/^S[A-Z2-7]{55}$/.test(secret)) { console.error("NFA_MCP_WRITE=1 needs NFA_MCP_SECRET (a testnet secret key)."); process.exit(1); }
  const kp = Keypair.fromSecret(secret);
  const { escrow } = clients(TESTNET, { publicKey: kp.publicKey(), ...basicNodeSigner(kp, TESTNET.networkPassphrase) });
  writer = {
    address: kp.publicKey(),
    takeAd: async (ad_id, amount) => sent(await (await escrow.take_ad({ ad_id, taker: kp.publicKey(), amount, recipient: undefined })).signAndSend()),
    releaseWithProof: async (deal_id, circuit_id, proof, pi) => sent(await (await escrow.release_with_proof({ deal_id, circuit_id, proof: Buffer.from(proof), public_inputs: chunks(pi) })).signAndSend()),
    claimPaid: async (deal_id, circuit_id, proof, pi) => sent(await (await escrow.claim_paid({ deal_id, circuit_id, proof: Buffer.from(proof), public_inputs: chunks(pi) })).signAndSend()),
    flagNotReceived: async (deal_id) => sent(await (await escrow.flag_not_received({ deal_id, caller: kp.publicKey() })).signAndSend()),
    escalate: async (deal_id) => sent(await (await escrow.escalate_to_arbiter({ deal_id })).signAndSend()),
    openOrder: (r) => openOrder({ net: TESTNET, signer: { publicKey: kp.publicKey(), ...basicNodeSigner(kp, TESTNET.networkPassphrase) } }, r),
  };
}

const server = buildServer(liveReader(process.env.NFA_API_URL ?? DEFAULT_API_URL), writer, {
  creditCircuit: process.env.NFA_CREDIT_CIRCUIT ?? join(root, "apps/web/public/circuits/testbank_credit.json"),
  debitCircuit: process.env.NFA_DEBIT_CIRCUIT ?? join(root, "apps/web/public/circuits/testbank_debit.json"),
  bankKeyPem: join(root, "fixtures/testbank/keys/nfa2026.public.pem"),
});
await server.connect(new StdioServerTransport());
console.error(`nfa-mcp ready (${writer ? `write tools enabled for ${writer.address}` : "read-only"})`);
