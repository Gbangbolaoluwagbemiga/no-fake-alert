/** Contract ids and endpoints per network. Testnet ids mirror deployments/testnet.json. */
export interface NfaNetwork {
  name: "testnet";
  rpcUrl: string;
  horizonUrl: string;
  networkPassphrase: string;
  explorer: string;
  contracts: { escrow: string; registry: string; verifier: string; arbitration: string; usdc: string; matchFund: string };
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
    escrow: "CCXL6WXFEYJA7MQVHLN7CUKN2VGVDQLRUKHNPX3KTGN5VIMUTRCBB4DD",
    registry: "CDLIJBI3NTT3WIT54ZUHAWQSZ5OIN2RDHPR4MWGBD4WKDF3J4TS3H6Y6",
    verifier: "CDQKPXRZM5H6NMRNN5WBJM3S5RBREXCNK2ZDHGCPXH3LYRWB5IFCWHH3",
    arbitration: "CDGXE6U4BFKFLLN5STE3M3MIIKLIPPAGJ5T6OU7M2VUJFIOYMX2W7KLU",
    usdc: "CBIELTK6YBZJU5UP2WWQEUCYKLPU6AUNZ2BQ4WWFEIE3USCIHMXQDAMA",
    /** Naira Match Fund: the second app built on verify_naira_payment (contracts/nfa-match-fund). */
    matchFund: "CANE6EGYGAN6Q5E2SREZNRJX73JSB4HXJ5AKP3LFJAZYGHPCJJNEH2SO",
  },
  circuits: { testbankCredit: "tb_credit", testbankDebit: "tb_debit" },
};

export const txUrl = (n: NfaNetwork, hash: string) => `${n.explorer}/tx/${hash}`;
export const contractUrl = (n: NfaNetwork, id: string) => `${n.explorer}/contract/${id}`;
export const accountUrl = (n: NfaNetwork, id: string) => `${n.explorer}/${id.startsWith("C") ? "contract" : "account"}/${id}`;
