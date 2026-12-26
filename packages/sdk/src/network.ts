/** Contract ids and endpoints per network. Testnet ids mirror deployments/testnet.json. */
export interface NfaNetwork {
  name: "testnet";
  rpcUrl: string;
  horizonUrl: string;
  networkPassphrase: string;
  explorer: string;
  contracts: { escrow: string; registry: string; verifier: string; arbitration: string; usdc: string; eurc: string; matchFund: string; attest: string };
  /** The escrow the last release replaced, if any. Its ads can still be paused, emptied and refunded. */
  previousEscrow?: string;
  /** The circuit id each bank's proofs are verified under. */
  circuits: { testbankCredit: string; testbankDebit: string; gtbankCredit: string; opayDebit: string };
  /** Beta circuits by DKIM key size: registered, but no key of these banks is, so they can't pay anything yet. */
  betaCircuits: Record<"ACCESS" | "ZENITH", Record<1024 | 2048, string>>;
}

export const TESTNET: NfaNetwork = {
  name: "testnet",
  rpcUrl: "https://soroban-testnet.stellar.org",
  horizonUrl: "https://horizon-testnet.stellar.org",
  networkPassphrase: "Test SDF Network ; September 2015",
  explorer: "https://stellar.expert/explorer/testnet",
  contracts: {
    escrow: "CCBNUX6SELQH5PA2XJXGU7XGV64JBS5KQCZIHSBXTRS4GV77NX6OGEJV",
    registry: "CCAGVCWZSVJK7HBS7GTKBGEYH22ZTA7TPUHIDMR76KPRQGW4AVCSQZVF",
    verifier: "CADD6P54E7J6EUXZKF3MCWZZB5ZH7ZXPS6W252SHMOEZFM6U5RBFEHLD",
    arbitration: "CARIBLTWT7QEC3D2K5KIXTOWXI56OYSEOW6KOV7J74ZBKNTEGSPI44YX",
    usdc: "CBIELTK6YBZJU5UP2WWQEUCYKLPU6AUNZ2BQ4WWFEIE3USCIHMXQDAMA",
    /** Circle's testnet EURC (issuer GB3Q6QDZYTHWT7E5PVS3W7FUT5GVAFC5KSZFFLPU25GO7VTC3NM2ZTVO, home domain circle.com). */
    eurc: "CCUUDM434BMZMYWYDITHFXHDMIVTGGD6T2I5UKNX5BSLXLW7HVR4MCGZ",
    /** Naira Match Fund: the second app built on verify_naira_payment (contracts/nfa-match-fund). */
    matchFund: "CB7TTIXHNS56377P7WL77HCMHHEWMMJ2TTQYCEOOWEC7X7N6P5PEIAHK",
    /** Proof of naira payment for any P2P platform: verify-only, no funds, no admin (contracts/nfa-attest). */
    attest: "CDUENQ5PV2FXEGQ5TE4SKNSJWAKNFUMSME2D62MLFACNDAZEIK5TEMMZ",
  },
  previousEscrow: "CDPKONTYQTU46NOSPXVDJWS6ASNX5JZFI7VIQI4BTLBFFZSWAQQF4YVP",
  circuits: { testbankCredit: "tb_credit", testbankDebit: "tb_debit", gtbankCredit: "gtb_cred2", opayDebit: "opay_db" },
  betaCircuits: { ACCESS: { 1024: "acc_cr1024", 2048: "acc_cr2048" }, ZENITH: { 1024: "zen_cr1024", 2048: "zen_cr2048" } },
};

/** Display symbol for an asset contract the escrow allows ("USDC", "EURC"); the id itself otherwise. */
export function assetSymbol(n: NfaNetwork, asset: string): string {
  if (asset === n.contracts.usdc) return "USDC";
  if (asset === n.contracts.eurc) return "EURC";
  return `${asset.slice(0, 4)}…${asset.slice(-4)}`;
}

export const txUrl = (n: NfaNetwork, hash: string) => `${n.explorer}/tx/${hash}`;
export const contractUrl = (n: NfaNetwork, id: string) => `${n.explorer}/contract/${id}`;
export const accountUrl = (n: NfaNetwork, id: string) => `${n.explorer}/${id.startsWith("C") ? "contract" : "account"}/${id}`;
