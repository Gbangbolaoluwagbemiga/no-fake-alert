import { Contract, StrKey, nativeToScVal } from "@stellar/stellar-sdk";

/**
 * Deposits from another chain with Circle CCTP V2: USDC burned on an EVM chain is minted on
 * Stellar and forwarded to the merchant's own address in one Stellar call, ready to lock into
 * an ad. Stellar is CCTP domain 27; inbound transfers go through Circle's `CctpForwarder`
 * (`mint_and_forward`), which mints to itself and forwards to the address in the hook data.
 *
 * Sources: developers.circle.com/cctp/references/stellar-contracts, the Stellar <-> Arc
 * quickstart, and a real Sepolia -> Stellar testnet transfer used as this module's test fixture.
 */
export const CCTP_TESTNET = {
  stellarDomain: 27,
  /** Circle's contracts on Stellar testnet. */
  forwarder: "CA66Q2WFBND6V4UEB7RD4SAXSVIWMD6RA4X3U32ELVFGXV5PJK4T4VSZ",
  messageTransmitter: "CBJ6MTCKKZG73PMDZCJMSFRD7DQEMI4FKDH7CGDSV4W6FHCRBCQAVVJY",
  tokenMessengerMinter: "CDNG7HXAPBWICI2E3AUBP3YZWZELJLYSB6F5CC7WLDTLTHVM74SLRTHP",
  /** Attestation service (sandbox = testnets). */
  iris: "https://iris-api-sandbox.circle.com",
  /** EVM source chains: TokenMessengerV2 and USDC per chain. */
  sources: {
    "ethereum-sepolia": { domain: 0, tokenMessenger: "0x8FE6B999Dc680CcFDD5Bf7EB0974218be2542DAA", usdc: "0x1c7D4B196Cb0C7B01d743Fbc6116a902379C7238" },
    "base-sepolia": { domain: 6, tokenMessenger: "0x8FE6B999Dc680CcFDD5Bf7EB0974218be2542DAA", usdc: "0x036CbD53842c5426634e7929541eC2318f3dCF7e" },
    "arc-testnet": { domain: 26, tokenMessenger: "0x8FE6B999Dc680CcFDD5Bf7EB0974218be2542DAA", usdc: "0x3600000000000000000000000000000000000000" },
  },
} as const;

export type CctpSource = keyof typeof CCTP_TESTNET.sources;

const hex = (b: Uint8Array) => Array.from(b, (x) => x.toString(16).padStart(2, "0")).join("");
const unhex = (h: string) => Uint8Array.from((h.replace(/^0x/, "").match(/../g) ?? []).map((x) => parseInt(x, 16)));

/** The forwarder's 32-byte id, used as both `mintRecipient` and `destinationCaller` on the EVM side. */
export function forwarderBytes32(forwarder: string = CCTP_TESTNET.forwarder): string {
  if (!StrKey.isValidContract(forwarder)) throw new Error("not a contract address");
  return "0x" + hex(StrKey.decodeContract(forwarder));
}

/**
 * Hook data telling the forwarder where to send the minted USDC: 24 zero bytes, a uint32
 * version (0), a uint32 length, then the recipient's strkey (G, M or C) as UTF-8.
 */
export function cctpHookData(recipient: string): string {
  if (!(StrKey.isValidEd25519PublicKey(recipient) || StrKey.isValidContract(recipient) || StrKey.isValidMed25519PublicKey(recipient))) {
    throw new Error("the forward recipient must be a Stellar G, M or C address");
  }
  const r = new TextEncoder().encode(recipient);
  const out = new Uint8Array(32 + r.length);
  new DataView(out.buffer).setUint32(24, 0);
  new DataView(out.buffer).setUint32(28, r.length);
  out.set(r, 32);
  return "0x" + hex(out);
}

/**
 * Arguments for `TokenMessengerV2.depositForBurnWithHook` on the EVM source chain. `amount`
 * is in the source chain's USDC units (6 decimals). Getting `mintRecipient` or
 * `destinationCaller` wrong strands the funds, so both are always the forwarder.
 */
export function depositForBurnArgs(source: CctpSource, amount: bigint, recipient: string, maxFee = 0n) {
  const s = CCTP_TESTNET.sources[source];
  const fwd = forwarderBytes32();
  return {
    tokenMessenger: s.tokenMessenger,
    approve: { token: s.usdc, spender: s.tokenMessenger, amount },
    args: [amount, CCTP_TESTNET.stellarDomain, fwd, s.usdc, fwd, maxFee, 2000, cctpHookData(recipient)] as const,
    abi: "function depositForBurnWithHook(uint256 amount, uint32 destinationDomain, bytes32 mintRecipient, address burnToken, bytes32 destinationCaller, uint256 maxFee, uint32 minFinalityThreshold, bytes hookData)",
  };
}

export interface CctpMessage {
  sourceDomain: number;
  destinationDomain: number;
  nonce: string;
  destinationCaller: string;
  mintRecipient: string;
  /** Amount in source-chain USDC units (6 decimals). */
  amount: bigint;
  /** Where the forwarder sends the USDC on Stellar, from the hook data. */
  forwardRecipient: string | null;
}

/** Decodes a CCTP V2 message with a burn body (what `mint_and_forward` receives). */
export function parseCctpMessage(message: string | Uint8Array): CctpMessage {
  const m = typeof message === "string" ? unhex(message) : message;
  if (m.length < 148 + 228) throw new Error("not a CCTP V2 burn message");
  const v = new DataView(m.buffer, m.byteOffset, m.byteLength);
  const b32 = (o: number) => "0x" + hex(m.slice(o, o + 32));
  const body = 148;
  const amount = BigInt("0x" + hex(m.slice(body + 68, body + 100)));
  const hook = m.slice(body + 228);
  let forwardRecipient: string | null = null;
  if (hook.length >= 32) {
    const len = new DataView(hook.buffer, hook.byteOffset).getUint32(28);
    if (hook.length >= 32 + len) forwardRecipient = new TextDecoder().decode(hook.slice(32, 32 + len));
  }
  return {
    sourceDomain: v.getUint32(4),
    destinationDomain: v.getUint32(8),
    nonce: b32(12),
    destinationCaller: b32(108),
    mintRecipient: b32(body + 36),
    amount,
    forwardRecipient,
  };
}

/**
 * Polls Circle's attestation service until the burn is attested. Standard transfers take
 * the source chain's finality (minutes on Ethereum Sepolia). Polls every 5 s: well under
 * Iris's 40 requests/second limit, whose penalty is a five-minute block.
 */
export async function fetchCctpAttestation(
  sourceDomain: number,
  burnTxHash: string,
  opts: { fetchImpl?: typeof fetch; pollMs?: number; timeoutMs?: number; onPoll?: (status: string) => void } = {},
): Promise<{ message: string; attestation: string }> {
  const f = opts.fetchImpl ?? fetch;
  const until = Date.now() + (opts.timeoutMs ?? 30 * 60_000);
  for (;;) {
    const r = await f(`${CCTP_TESTNET.iris}/v2/messages/${sourceDomain}?transactionHash=${encodeURIComponent(burnTxHash)}`);
    if (r.ok) {
      const j = (await r.json()) as { messages?: Array<{ status: string; message: string; attestation: string }> };
      const m = j.messages?.[0];
      opts.onPoll?.(m?.status ?? "pending");
      if (m?.status === "complete" && m.message && m.attestation && m.attestation !== "PENDING") return { message: m.message, attestation: m.attestation };
    } else if (r.status !== 404) {
      throw new Error(`Circle attestation service: HTTP ${r.status}`);
    }
    if (Date.now() > until) throw new Error("No attestation yet. Standard CCTP transfers wait for source-chain finality; try again in a few minutes.");
    await new Promise((res) => setTimeout(res, opts.pollMs ?? 5_000));
  }
}

/**
 * Checks an attested message is a transfer to Stellar, minted through the forwarder, for the
 * expected recipient, before anyone pays a fee to submit it.
 */
export function checkCctpForRecipient(message: string, recipient: string): CctpMessage {
  const m = parseCctpMessage(message);
  const fwd = forwarderBytes32().toLowerCase();
  if (m.destinationDomain !== CCTP_TESTNET.stellarDomain) throw new Error(`This transfer goes to CCTP domain ${m.destinationDomain}, not Stellar (27).`);
  if (m.mintRecipient.toLowerCase() !== fwd || m.destinationCaller.toLowerCase() !== fwd) throw new Error("This transfer isn't routed through Circle's Stellar forwarder, so it can't be claimed here.");
  if (m.forwardRecipient !== recipient) throw new Error(`This transfer is for ${m.forwardRecipient ?? "no address"}, not your wallet.`);
  return m;
}

/** The Stellar operation that mints the attested USDC and forwards it. Anyone may submit it. */
export function mintAndForwardOp(message: string, attestation: string, forwarder: string = CCTP_TESTNET.forwarder) {
  return new Contract(forwarder).call(
    "mint_and_forward",
    nativeToScVal(Buffer.from(unhex(message)), { type: "bytes" }),
    nativeToScVal(Buffer.from(unhex(attestation)), { type: "bytes" }),
  );
}
