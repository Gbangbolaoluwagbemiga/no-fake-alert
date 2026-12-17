/**
 * Moves testnet USDC from an EVM chain to a Stellar address with Circle CCTP V2, ready to lock
 * into an ad: burn on the source chain, wait for Circle's attestation, then `mint_and_forward`
 * on Stellar (anyone may submit it; a fresh friendbot account pays the fee here).
 *
 *   EVM_PRIVATE_KEY=0x… SOURCE=base-sepolia AMOUNT=5 RECIPIENT=G…|C… pnpm --filter @nofakealert/scripts cctp-deposit
 *   CLAIM=<burn tx hash> SOURCE=base-sepolia RECIPIENT=… pnpm --filter @nofakealert/scripts cctp-deposit   # claim only
 *
 * The EVM key needs source-chain gas and test USDC (faucet.circle.com). It is read from env and
 * never printed. The merchant then locks the USDC into an ad from the dashboard.
 */
import { BASE_FEE, Keypair, TransactionBuilder, rpc } from "@stellar/stellar-sdk";
import { createPublicClient, createWalletClient, http, parseAbi, type Hex } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { baseSepolia, sepolia } from "viem/chains";
import { CCTP_TESTNET, TESTNET, checkCctpForRecipient, depositForBurnArgs, fetchCctpAttestation, mintAndForwardOp, type CctpSource } from "@nofakealert/sdk";

const SOURCE = (process.env.SOURCE ?? "base-sepolia") as CctpSource;
const CHAINS = { "base-sepolia": baseSepolia, "ethereum-sepolia": sepolia } as const;
const chain = CHAINS[SOURCE as keyof typeof CHAINS];
if (!chain) throw new Error(`SOURCE must be one of ${Object.keys(CHAINS).join(", ")}`);
const recipient = process.env.RECIPIENT ?? "";
const src = CCTP_TESTNET.sources[SOURCE];

async function burn(): Promise<Hex> {
  const key = process.env.EVM_PRIVATE_KEY as Hex | undefined;
  if (!key) throw new Error("EVM_PRIVATE_KEY is required to burn (or pass CLAIM=<burn tx hash>)");
  const amount = BigInt(Math.round(Number(process.env.AMOUNT ?? "1") * 1e6));
  const account = privateKeyToAccount(key);
  const pub = createPublicClient({ chain, transport: http() });
  const wallet = createWalletClient({ account, chain, transport: http() });
  const d = depositForBurnArgs(SOURCE, amount, recipient);
  console.log(`burning ${Number(amount) / 1e6} USDC on ${SOURCE} from ${account.address} for ${recipient}`);
  const approve = await wallet.writeContract({
    address: d.approve.token as Hex, abi: parseAbi(["function approve(address spender, uint256 amount) returns (bool)"]),
    functionName: "approve", args: [d.approve.spender as Hex, amount],
  });
  await pub.waitForTransactionReceipt({ hash: approve });
  const [amt, domain, mintRecipient, burnToken, caller, maxFee, finality, hook] = d.args;
  const hash = await wallet.writeContract({
    address: d.tokenMessenger as Hex, abi: parseAbi([d.abi]), functionName: "depositForBurnWithHook",
    args: [amt, domain, mintRecipient as Hex, burnToken as Hex, caller as Hex, maxFee, finality, hook as Hex],
  });
  await pub.waitForTransactionReceipt({ hash });
  console.log(`burn tx ${hash}`);
  return hash;
}

async function claim(burnTx: string) {
  console.log("waiting for Circle's attestation (standard transfers wait for source-chain finality)…");
  const { message, attestation } = await fetchCctpAttestation(src.domain, burnTx, { onPoll: (s) => process.stdout.write(`  ${s}\r`) });
  const m = checkCctpForRecipient(message, recipient);
  console.log(`\nattested: ${Number(m.amount) / 1e6} USDC to ${m.forwardRecipient}`);
  const server = new rpc.Server(TESTNET.rpcUrl);
  const payer = Keypair.random();
  await fetch(`https://friendbot.stellar.org/?addr=${payer.publicKey()}`);
  const tx = new TransactionBuilder(await server.getAccount(payer.publicKey()), { fee: BASE_FEE, networkPassphrase: TESTNET.networkPassphrase })
    .addOperation(mintAndForwardOp(message, attestation)).setTimeout(60).build();
  const prepared = await server.prepareTransaction(tx);
  prepared.sign(payer);
  const sent = await server.sendTransaction(prepared);
  for (let i = 0; i < 30; i++) {
    const r = await server.getTransaction(sent.hash);
    if (r.status === "SUCCESS") return console.log(`minted on Stellar: ${TESTNET.explorer}/tx/${sent.hash}`);
    if (r.status === "FAILED") throw new Error(`mint_and_forward failed: ${sent.hash}`);
    await new Promise((res) => setTimeout(res, 2000));
  }
  throw new Error(`mint_and_forward not confirmed yet: ${sent.hash}`);
}

if (!recipient) throw new Error("RECIPIENT (the merchant's Stellar G or C address) is required");
await claim(process.env.CLAIM ?? (await burn()));
