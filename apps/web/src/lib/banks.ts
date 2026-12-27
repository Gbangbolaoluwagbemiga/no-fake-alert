/** Banks nobody has shared a real alert for yet. People can check one on /verify; none is supported until its circuit and key are on-chain. */
export const BANKS_TO_TEST = ["Kuda", "Moniepoint", "UBA", "First Bank", "PalmPay"] as const;

/**
 * Beta: the circuits are registered, but their alert format comes from published samples and no key
 * of the bank is in nfa_registry. A proof can be made and checked on Stellar; it can't pay an
 * order and gets no shareable receipt. The signer's key is read from the bank's own public DNS.
 */
export const BETA_BANKS = {
  "accessbankplc.com": { id: "ACCESS", name: "Access Bank" },
} as const;
export const BETA_BANK_NAMES = Object.values(BETA_BANKS).map((b) => b.name);

/** A bank whose alerts for money received can be proven, so its account can be paid on /platforms. */
export interface ReceivingBank {
  id: "GTBANK" | "ZENITH" | "TESTBANK";
  name: string;
  domain: string;
  pem: string;
  /** The alert proves the account holder's name and visible digits instead of the inbox (D-049). */
  holder?: true;
}

/** Adding a bank: its worker setup (prove.worker.ts), its circuit on the API (own-orders.ts) and one line here. */
export const RECEIVING_BANKS: ReceivingBank[] = [
  { id: "GTBANK", name: "GTBank", domain: "gtbank.com", pem: "/circuits/gtbank-mail4.pem" },
  { id: "ZENITH", name: "Zenith Bank (beta)", domain: "zenithbank.com", pem: "/circuits/zenith-selector1.pem", holder: true },
  { id: "TESTBANK", name: "TestBank (demo)", domain: "alerts.testbank.nfa", pem: "/circuits/testbank-nfa2026.pem" },
];
