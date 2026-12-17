/** Contract ids and endpoints per network. Testnet ids mirror deployments/testnet.json. */
export interface NfaNetwork {
  name: "testnet";
  rpcUrl: string;
  horizonUrl: string;
  networkPassphrase: string;
  explorer: string;
  contracts: { escrow: string; registry: string; verifier: string; arbitration: string; usdc: string; eurc: string; matchFund: string };
  /** The circuit id TESTBANK credit proofs are verified under. */
  circuits: { testbankCredit: string; testbankDebit: string };
}

export const TESTNET: NfaNetwork = {
  name: "testnet",
  rpcUrl: "https://soroban-testnet.stellar.org",
  horizonUrl: "https://horizon-testnet.stellar.org",
  networkPassphrase: "Test SDF Network ; September 2015",
  explorer: "https://stellar.expert/explorer/testnet",
  contracts: {
    escrow: "CBRCERVBEHC4V4CFGBJYVFMH2Q6TZBVWWKOR24T4AEMFADGEREH5OQPW",
    registry: "CDLIJBI3NTT3WIT54ZUHAWQSZ5OIN2RDHPR4MWGBD4WKDF3J4TS3H6Y6",
    verifier: "CCFQVQL6U3DLBD5U6TVIJQ3T4GOUVQB4UM57BGSETTSMLWIM4C3HYU2E",
    arbitration: "CC47L66BQTYDMFKE66PLWHRPYMRRQ3DAQLYAB3UG6R6LPP37MWBTPPIG",
    usdc: "CBIELTK6YBZJU5UP2WWQEUCYKLPU6AUNZ2BQ4WWFEIE3USCIHMXQDAMA",
    /** Circle's testnet EURC (issuer GB3Q6QDZYTHWT7E5PVS3W7FUT5GVAFC5KSZFFLPU25GO7VTC3NM2ZTVO, home domain circle.com). */
    eurc: "CCUUDM434BMZMYWYDITHFXHDMIVTGGD6T2I5UKNX5BSLXLW7HVR4MCGZ",
    /** Naira Match Fund: the second app built on verify_naira_payment (contracts/nfa-match-fund). */
    matchFund: "CB5OAAB6BSWUC67FHK4W6LP7V6HPMNRZAMUJWNVQRJDWJIDQT55SGBJA",
  },
  circuits: { testbankCredit: "tb_credit", testbankDebit: "tb_debit" },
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
