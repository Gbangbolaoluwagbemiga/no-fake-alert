import { checkReceipt, orders, reader, TESTNET } from "@nofakealert/sdk";
import type { Reader, StoredReceipt } from "./tools";

export const DEFAULT_API_URL = "https://api-production-01a06e64.up.railway.app";

/**
 * The production Reader: Stellar RPC for deals, ads and platform orders, and the NFA API for
 * receipt bytes. The API is a store, not a judge: checkReceipt re-verifies every receipt on
 * Stellar, so a wrong or altered byte from the API can only make a receipt fail.
 */
export function liveReader(apiUrl = DEFAULT_API_URL, net = TESTNET): Reader {
  const base = apiUrl.replace(/\/$/, "");
  const ord = orders(net);
  return {
    ...reader(net),
    order: (platform, orderId) => ord.get(platform, orderId),
    receipt: async (id) => {
      const res = await fetch(`${base}/receipts/${id}`, { signal: AbortSignal.timeout(15_000) });
      if (!res.ok) throw new Error("No such receipt.");
      return (await res.json()) as StoredReceipt;
    },
    checkReceipt: (r) => checkReceipt(r, net),
  };
}
