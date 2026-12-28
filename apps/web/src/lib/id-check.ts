import { api } from "@/lib/api";

/** Opens Didit's ID check for this wallet; /kyc/done sends the person back to the page they left. */
export async function startIdCheck(address: string): Promise<void> {
  const s = await api.kycDiditStart(address);
  sessionStorage.setItem("nfa-kyc-return", window.location.pathname);
  window.location.assign(s.url);
}
