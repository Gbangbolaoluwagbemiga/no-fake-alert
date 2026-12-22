/**
 * The exact bytes a merchant's Teller signs with its scoped `teller_signer` key when it asks the
 * shared Telegram bot for a private link or sends its own alert. `purpose` keeps a link
 * signature from being replayed as a notification. Shared by Teller (signs) and the API (verifies).
 */
export const tellerMessage = (purpose: "link" | "notify", merchant: string, adId: number, ts: number, text = "") =>
  `nfa-teller:${purpose}\n${merchant}\n${adId}\n${ts}\n${text}`;
