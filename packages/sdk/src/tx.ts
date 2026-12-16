/** The hash of a sent transaction, whichever field this stellar-sdk version fills. */
export function sentHash(sent: { sendTransactionResponse?: { hash?: string }; getTransactionResponse?: { txHash?: string } }): string {
  return sent.getTransactionResponse?.txHash ?? sent.sendTransactionResponse?.hash ?? "";
}
