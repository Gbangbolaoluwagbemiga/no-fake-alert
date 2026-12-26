/** Banks nobody has shared a real alert for yet. People can check one on /verify; none is supported until its circuit and key are on-chain. */
export const BANKS_TO_TEST = ["Kuda", "Moniepoint", "Access Bank", "Zenith Bank", "UBA", "First Bank", "PalmPay"] as const;

/** A bank whose alerts for money received can be proven, so its account can be paid on /platforms. */
export interface ReceivingBank { id: "GTBANK" | "TESTBANK"; name: string; domain: string; pem: string }

/** Adding a bank: its worker setup (prove.worker.ts), its circuit on the API (own-orders.ts) and one line here. */
export const RECEIVING_BANKS: ReceivingBank[] = [
  { id: "GTBANK", name: "GTBank", domain: "gtbank.com", pem: "/circuits/gtbank-mail4.pem" },
  { id: "TESTBANK", name: "TestBank (demo)", domain: "alerts.testbank.nfa", pem: "/circuits/testbank-nfa2026.pem" },
];
