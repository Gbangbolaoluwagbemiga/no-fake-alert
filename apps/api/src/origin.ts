import { reader, type NfaNetwork } from "@nofakealert/sdk";
import type { Store } from "./store";

/**
 * Who made the numbers. Every address we control is listed with what it is; activity from
 * those addresses is "ours" (demo desk, demo platforms, test scripts). Everything else is
 * "not ours". That figure is an upper bound on outside use: our automated browser tests
 * create fresh passkey wallets that we can't tell apart from a stranger's.
 */
export const KNOWN_TEST_ADDRESSES: Record<string, string> = {
  GCUIXBX2HFYE25FJVUHECQHEKBORVJNUOARFHXHT3TSI6N2OKDF5KELO: "e2e script merchant",
  GDYJDU3OIKXC5ZKFSZPHI32BYQCYMRRKN63JIOPBLYPYDVVFE4NJD7Q2: "e2e script buyer",
  GBHHBA6RYIZ4VTVQTDM754RVYR5YJAPGZDKUVMQOS4TQGY6GQKYKLYGU: "e2e script teller",
  GBS5O7YGCAPHCQ3MR5ASMZOZ5KIXJT3BYWGLGWVWSAYTQG7BOZEVLC7Q: "e2e script platform A",
  GB5MJQPALAGJPBGS3IGVLKBNO3ZF2ZFYJO5MKB3IMVZFGWMMDQOPLQ3H: "e2e script platform B",
  GC6I7FW6PQBTSEZKALWHZMAPB6Q3HA3BOKSNZLZQOPSXZAI25NJ2M7HI: "e2e script relayer",
  GBNGF5U57EUMA47263FWWDTM2NGZYLF4EXSFXKUHGXL373SF4HC3YYVO: "deployer",
  GBGJKZUWZZL42O2UJ34WQ7QZQYOKN57VSF3ZCAYCNXG4JTICDK3LNPHM: "local development desk",
  GCLPNH5LJ5OVW3QGDO7YMUANJ4IXSPJUFQWSRPS44S5N2BVMYBDANRKK: "local development teller",
  GBVIRLKXHVRKMCH7PJ6L2KBYVKL4AUYW35ZIHFVUMZJXUH7N3Q3EJYMK: "local demo platform A",
  GBJCHFKPE5Z3GTC3ZYILEZFKRL3YE672DTHJNOM2XAT3KQDZUHJIE2QV: "local demo platform B",
};

export interface Origin {
  ads: { ours: number; notOurs: number };
  deals: { ours: number; notOurs: number; scanned: number };
  platformOrders: { ours: number; notOurs: number };
  /** Platform orders marked paid by a verified proof (payment_verified events on nfa_attest). */
  platformProofs: number;
  ourAddresses: Record<string, string>;
  note: string;
}

/** Pure classification, unit-tested. */
export function splitOrigin(
  ours: Record<string, string>,
  ads: Array<{ merchant: string }>,
  deals: Array<{ merchant: string; payer: string; locker: string }>,
  platforms: string[],
): Omit<Origin, "ourAddresses" | "note" | "platformProofs"> {
  const mine = (a: string) => a in ours;
  const split = <T>(xs: T[], f: (x: T) => boolean) => ({ ours: xs.filter(f).length, notOurs: xs.filter((x) => !f(x)).length });
  return {
    ads: split(ads, (a) => mine(a.merchant)),
    // A deal counts as ours if either side is ours. Buyers on our desk include our browser tests.
    deals: { ...split(deals, (d) => mine(d.merchant) || mine(d.payer) || mine(d.locker)), scanned: deals.length },
    platformOrders: split(platforms, mine),
  };
}

export function originStats(net: NfaNetwork, store: Store, hosted: Record<string, string>) {
  const ours = { ...KNOWN_TEST_ADDRESSES, ...hosted };
  const read = reader(net);
  let last: { at: number; v: Origin } | null = null;
  let counting: Promise<Origin> | null = null;
  /** Counting takes a few hundred reads, so visitors get the last figures while one refresh runs. */
  return async function origin(): Promise<Origin> {
    if (last && Date.now() - last.at < 60_000) return last.v;
    counting ??= count().finally(() => { counting = null; });
    if (!last) return counting;
    counting.catch(() => undefined); // still the last good figures; the next visit tries again
    return last.v;
  };
  async function count(): Promise<Origin> {
    const ads = await read.ads();
    const deals = await read.recentDeals(300);
    const opened = await store.events({ contract: "attest", topic: "order_opened", limit: 1000 });
    const verified = await store.events({ contract: "attest", topic: "payment_verified", limit: 1000 });
    const v: Origin = {
      ...splitOrigin(ours, ads, deals, opened.map((e) => String((e.value as { platform?: string }).platform))),
      platformProofs: verified.length,
      ourAddresses: ours,
      note: "Ours = our demo desk, demo platforms, match-fund demo and test scripts, listed by address. 'Not ours' is an upper bound: our automated browser tests also create fresh passkey wallets. We know of no outside users yet.",
    };
    last = { at: Date.now(), v };
    return v;
  }
}
