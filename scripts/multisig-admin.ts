/**
 * 2-of-3 governance for the admin roles (threat T13). The admin becomes a Stellar account whose
 * master key is disabled and whose three signers each have weight 1, with every threshold at 2,
 * so any change to bank keys, circuits, arbiters or escrow parameters needs two of three people.
 * Soroban checks it natively: the account's authorization carries two ed25519 signatures.
 *
 *   pnpm --filter @nofakealert/scripts multisig setup      # governance account + 3 signer keys
 *   pnpm --filter @nofakealert/scripts multisig transfer [escrow,arbitration]   # admins -> governance (default: all four)
 *   pnpm --filter @nofakealert/scripts multisig demo       # one signature is refused, two are accepted (on-chain)
 *   pnpm --filter @nofakealert/scripts multisig call <contract> <fn> '<json args>' [signer indexes, e.g. 0,2]
 *   pnpm --filter @nofakealert/scripts multisig propose-circuit <circuit_id> <bank_id> <package> <kind 0|1> <binding 0|1>
 *   pnpm --filter @nofakealert/scripts multisig propose-key <bank_id> '<KeyEntry json from registry-entry>'
 *   pnpm --filter @nofakealert/scripts multisig execute <registry|verifier> <proposal_id>   # after the timelock; anyone may call
 *
 * Calls whose fee won't fit the uint32 fee field (activating a large verification key) are sent
 * as fee-bump transactions automatically. NFA_FEE_BUMP=always forces that path, to test it cheaply.
 *
 * Testnet stand-in: the three signer keys are kept together in ~/nfa-private/governance.json
 * (mode 600, outside the repo, never printed). On mainnet each signer is a different person
 * with their own wallet (docs/MAINNET.md). The deployer key never leaves the Stellar CLI: this
 * script builds transactions and `stellar tx sign --sign-with-key nfa-deployer` signs them.
 */
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import {
  Address, BASE_FEE, Contract, Horizon, Keypair, Networks, Operation, SorobanDataBuilder, Transaction, TransactionBuilder, authorizeEntry, contract, nativeToScVal, rpc, scValToNative, xdr,
} from "@stellar/stellar-sdk";

const ROOT = join(import.meta.dirname, "..");
const DEP = JSON.parse(readFileSync(join(ROOT, "deployments/testnet.json"), "utf8")) as Record<string, string>;
const RPC = "https://soroban-testnet.stellar.org";
const server = new rpc.Server(RPC);
const horizon = new Horizon.Server("https://horizon-testnet.stellar.org");
const PASS = Networks.TESTNET;
const STORE = join(homedir(), "nfa-private", "governance.json");

type Gov = { account: string; accountSecret: string; signers: string[] };
const loadGov = (): Gov => JSON.parse(readFileSync(STORE, "utf8")) as Gov;
const deployer = () => execFileSync("stellar", ["keys", "address", "nfa-deployer"]).toString().trim();
const explorer = (h: string) => `https://stellar.expert/explorer/testnet/tx/${h}`;

async function friendbot(pub: string) {
  const r = await fetch(`https://friendbot.stellar.org/?addr=${pub}`);
  if (!r.ok && r.status !== 400) throw new Error(`friendbot ${r.status}`);
}

async function setup() {
  if (existsSync(STORE)) throw new Error(`${STORE} exists already; refusing to replace governance keys`);
  const account = Keypair.random();
  const signers = [Keypair.random(), Keypair.random(), Keypair.random()];
  await friendbot(account.publicKey());
  const src = await horizon.loadAccount(account.publicKey());
  const tx = new TransactionBuilder(src, { fee: BASE_FEE, networkPassphrase: PASS })
    .addOperation(Operation.setOptions({ signer: { ed25519PublicKey: signers[0]!.publicKey(), weight: 1 } }))
    .addOperation(Operation.setOptions({ signer: { ed25519PublicKey: signers[1]!.publicKey(), weight: 1 } }))
    .addOperation(Operation.setOptions({ signer: { ed25519PublicKey: signers[2]!.publicKey(), weight: 1 } }))
    .addOperation(Operation.setOptions({ masterWeight: 0, lowThreshold: 2, medThreshold: 2, highThreshold: 2 }))
    .setTimeout(60).build();
  tx.sign(account);
  const res = await horizon.submitTransaction(tx);
  mkdirSync(join(homedir(), "nfa-private"), { recursive: true });
  writeFileSync(STORE, JSON.stringify({ account: account.publicKey(), accountSecret: account.secret(), signers: signers.map((s) => s.secret()) }, null, 2), { mode: 0o600 });
  chmodSync(STORE, 0o600);
  console.log(`governance account ${account.publicKey()} (master key disabled, 3 signers, thresholds 2/2/2)`);
  console.log(`signers: ${signers.map((s) => s.publicKey()).join(", ")}`);
  console.log(`setOptions tx: ${explorer(res.hash)}`);
}

/**
 * Signs every authorization entry for the governance account with the chosen signers.
 * A Stellar account's Soroban signature is a vec of {public_key, signature}, sorted by key;
 * the host adds up the signers' weights against the account's medium threshold.
 */
async function signGovAuth(entries: xdr.SorobanAuthorizationEntry[], gov: Gov, use: number[]) {
  const until = (await server.getLatestLedger()).sequence + 60;
  const keys = use.map((i) => Keypair.fromSecret(gov.signers[i]!)).sort((a, b) => Buffer.compare(a.rawPublicKey(), b.rawPublicKey()));
  return Promise.all(entries.map(async (e) => {
    try {
      return await authorizeEntry(e, async (_preimage: unknown, payload: Uint8Array) => ({
        signatureScVal: nativeToScVal(keys.map((kp) => nativeToScVal(
          { public_key: kp.rawPublicKey(), signature: kp.sign(Buffer.from(payload)) },
          { type: { public_key: ["symbol", null], signature: ["symbol", null] } },
        ))),
        address: gov.account,
      }), until, PASS, gov.account);
    } catch {
      return e; // not the governance account's entry (e.g. the source account's own)
    }
  }));
}

let lastReturn: xdr.ScVal | null = null;

/** Builds, governance-signs and submits one contract call. `source` pays: "deployer" (signed by the CLI) or a fresh account. */
// A transaction's own fee field is a uint32 (at most ~429 XLM). Activating a large verification
// key writes enough persistent state that testnet rent alone is ~1,700 XLM, so it can't be paid
// that way. The resource fee inside the Soroban data is an int64, and a fee-bump envelope's outer
// fee is an int64 too: the inner transaction states the real resource fee, and a second fresh
// friendbot account pays for it through the bump (docs/DECISIONS.md D-fee-bump).
const UINT32_FEE_ROOM = 4_000_000_000n;

async function feeBumped(draft: Transaction, sim: rpc.Api.SimulateTransactionSuccessResponse, source: Keypair): Promise<string> {
  const resourceFee = (BigInt(sim.minResourceFee) * 115n) / 100n; // 15% margin, as the CLI does
  const inner = TransactionBuilder.cloneFrom(draft, { fee: BASE_FEE, sorobanData: new SorobanDataBuilder(sim.transactionData.build()).setResourceFee(1).build() }).build();
  const env = inner.toEnvelope() as unknown as { value: { tx: { ext: { value: { resourceFee: unknown } } } } };
  env.value.tx.ext.value.resourceFee = xdr.Int64.fromString(resourceFee.toString());
  const tx = new Transaction(env as unknown as xdr.TransactionEnvelope, PASS);
  tx.sign(source);
  const bumper = Keypair.random();
  await friendbot(bumper.publicKey());
  const bump = TransactionBuilder.buildFeeBumpTransaction(bumper, BASE_FEE, tx, PASS);
  bump.sign(bumper);
  console.log(`resource fee above the uint32 fee field: paying ${Number(resourceFee) / 1e7} XLM through a fee-bump`);
  return bump.toXDR();
}

async function invoke(contractId: string, fn: string, args: xdr.ScVal[], use: number[], source: "deployer" | "fresh") {
  const gov = loadGov();
  let payer: Keypair | null = null;
  let srcPub = deployer();
  if (source === "fresh") { payer = Keypair.random(); await friendbot(payer.publicKey()); srcPub = payer.publicKey(); }
  const op = new Contract(contractId).call(fn, ...args);
  const build = async (auth?: xdr.SorobanAuthorizationEntry[]) => {
    const b = new TransactionBuilder(await server.getAccount(srcPub), { fee: BASE_FEE, networkPassphrase: PASS }).setTimeout(120);
    if (auth) {
      b.addOperation(Operation.invokeHostFunction({ func: xdr.HostFunction.hostFunctionTypeInvokeContract(new xdr.InvokeContractArgs({
        contractAddress: new Address(contractId).toScAddress(), functionName: fn, args,
      })), auth }));
    } else b.addOperation(op);
    return b.build();
  };
  const sim = await server.simulateTransaction(await build());
  if (!rpc.Api.isSimulationSuccess(sim)) throw new Error(`simulation failed: ${(sim as { error?: string }).error?.slice(0, 300)}`);
  const signed = await signGovAuth(sim.result!.auth, gov, use);
  // Re-simulate with the signed entries so the fee covers signature checks; enforcing mode also
  // rejects here if the signatures don't meet the threshold.
  const resim = await server.simulateTransaction(await build(signed));
  if (!rpc.Api.isSimulationSuccess(resim)) throw new Error(`simulation failed: ${(resim as { error?: string }).error?.slice(0, 300)}`);
  let envelope: string;
  if (payer && (BigInt(resim.minResourceFee) > UINT32_FEE_ROOM || process.env.NFA_FEE_BUMP === "always")) envelope = await feeBumped(await build(signed), resim, payer);
  else {
    const tx = rpc.assembleTransaction(await build(signed), resim).build();
    if (payer) { tx.sign(payer); envelope = tx.toXDR(); }
    else envelope = execFileSync("stellar", ["tx", "sign", "--sign-with-key", "nfa-deployer", "--network", "testnet"], { input: tx.toXDR() }).toString().trim();
  }
  const sent = await server.sendTransaction(TransactionBuilder.fromXDR(envelope, PASS));
  if (sent.status === "ERROR") throw new Error(`send failed: ${JSON.stringify(sent.errorResult).slice(0, 200)}`);
  for (let i = 0; i < 30; i++) {
    const r = await server.getTransaction(sent.hash);
    if (r.status === "SUCCESS") { lastReturn = r.returnValue ?? null; return sent.hash; }
    if (r.status === "FAILED") throw new Error(`failed on-chain: ${sent.hash}`);
    await new Promise((res) => setTimeout(res, 2000));
  }
  throw new Error(`not confirmed: ${sent.hash}`);
}

const addr = (a: string) => new Address(a).toScVal();

async function transfer(only = "registry,verifier,escrow,arbitration") {
  const gov = loadGov();
  const pick = new Set(only.split(","));
  for (const [name, id] of [["registry", DEP.registry], ["verifier", DEP.verifier], ["arbitration", DEP.arbitration]] as const) {
    if (!pick.has(name)) continue;
    const h = await invoke(id!, "transfer_admin", [addr(gov.account)], [0, 1], "deployer");
    console.log(`${name} admin -> governance: ${explorer(h)}`);
  }
  if (!pick.has("escrow")) return;
  // Escrow: set_config with the new admin (only the current admin signs; nothing else changes).
  const esc = await contract.Client.from({ contractId: DEP.escrow!, rpcUrl: RPC, networkPassphrase: PASS });
  const cfg = (await (esc as unknown as { config(): Promise<{ result: { unwrap(): Record<string, unknown> } }> }).config()).result.unwrap();
  const newCfg = { ...cfg, admin: gov.account };
  const scv = esc.spec.funcArgsToScVals("set_config", { new_config: newCfg });
  const h = await invoke(DEP.escrow!, "set_config", scv, [], "deployer");
  console.log(`escrow admin -> governance: ${explorer(h)}`);
}

/**
 * Shows the rule on-chain with an admin-only call that changes nothing: removing a random
 * address from the verifier's consumer allowlist. One governor's signature is refused; two
 * are accepted.
 */
async function demo() {
  const args = [addr(Keypair.random().publicKey()), xdr.ScVal.scvBool(false)];
  try {
    await invoke(DEP.verifier!, "set_consumer", args, [0], "fresh");
    throw new Error("a single signature was accepted: governance is NOT 2-of-3");
  } catch (e) {
    if ((e as Error).message.includes("NOT 2-of-3")) throw e;
    console.log(`one signature: refused (${(e as Error).message.slice(0, 140)})`);
  }
  const h = await invoke(DEP.verifier!, "set_consumer", args, [0, 2], "fresh");
  console.log(`two signatures (signers 1 and 3): accepted ${explorer(h)}`);
}

async function call(id: string, fn: string, json: string, use: string) {
  const c = await contract.Client.from({ contractId: id, rpcUrl: RPC, networkPassphrase: PASS });
  const h = await invoke(id, fn, c.spec.funcArgsToScVals(fn, JSON.parse(json)), use.split(",").map(Number), "fresh");
  console.log(explorer(h));
}

/**
 * Proposes a circuit to nfa-verifier. The verification key is derived here from the circuit
 * compiled from source (`cd circuits && nargo compile`), never copied in (same rule as
 * deploy-testnet.sh). Proof system 1 = UltraHonk Keccak ZK (bb -t evm, D-028).
 */
async function proposeCircuit(circuitId: string, bankId: string, pkg: string, kind: number, binding: number) {
  const dir = mkdtempSync(join(tmpdir(), "nfa-vk-"));
  try {
    execFileSync("bb", ["write_vk", "-t", "evm", "-b", join(ROOT, "circuits/target", `${pkg}.json`), "-o", dir], { stdio: "ignore" });
    const vk = readFileSync(join(dir, "vk"));
    const args = [xdr.ScVal.scvSymbol(circuitId), xdr.ScVal.scvSymbol(bankId), xdr.ScVal.scvU32(kind), xdr.ScVal.scvU32(binding), xdr.ScVal.scvU32(1), xdr.ScVal.scvBytes(vk)];
    const h = await invoke(DEP.verifier!, "propose_circuit", args, [0, 1], "fresh");
    console.log(`propose_circuit ${circuitId} (${bankId}, vk sha256 ${createHash("sha256").update(vk).digest("hex").slice(0, 16)}…): proposal ${scValToNative(lastReturn!)} ${explorer(h)}`);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

/** Proposes a bank DKIM key to nfa-registry (entry from `registry-entry`; hashes are hex). */
async function proposeKey(bankId: string, json: string) {
  const e = JSON.parse(json) as Record<string, unknown>;
  for (const k of ["dkim_domain_hash", "from_domain_hash", "key_hash"]) e[k] = Buffer.from(String(e[k]), "hex");
  const c = await contract.Client.from({ contractId: DEP.registry!, rpcUrl: RPC, networkPassphrase: PASS });
  const h = await invoke(DEP.registry!, "propose_key", c.spec.funcArgsToScVals("propose_key", { bank_id: bankId, entry: e }), [0, 1], "fresh");
  console.log(`propose_key ${bankId}: proposal ${scValToNative(lastReturn!)} ${explorer(h)}`);
}

async function execute(which: string, id: string) {
  const [contractId, fn] = which === "registry" ? [DEP.registry!, "execute_key"] : which === "verifier" ? [DEP.verifier!, "execute_circuit"] : ["", ""];
  if (!contractId) throw new Error("execute <registry|verifier> <proposal_id>");
  const h = await invoke(contractId, fn, [xdr.ScVal.scvU32(Number(id))], [], "fresh");
  console.log(`${fn} ${id}: ${explorer(h)}`);
}

const [cmd, ...rest] = process.argv.slice(2);
if (cmd === "setup") await setup();
else if (cmd === "transfer") await transfer(process.argv[3]);
else if (cmd === "demo") await demo();
else if (cmd === "call") await call(rest[0]!, rest[1]!, rest[2] ?? "{}", rest[3] ?? "0,1");
else if (cmd === "propose-circuit") await proposeCircuit(rest[0]!, rest[1]!, rest[2]!, Number(rest[3]), Number(rest[4]));
else if (cmd === "propose-key") await proposeKey(rest[0]!, rest[1]!);
else if (cmd === "execute") await execute(rest[0]!, rest[1]!);
else console.log("usage: multisig setup | transfer | demo | call <contract> <fn> '<json args>' [signers]");
