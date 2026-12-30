import { lookup } from "node:dns/promises";
import { request } from "node:https";
import { BlockList, isIP, type LookupFunction } from "node:net";

const v4 = new BlockList();
for (const [net, bits] of [
  ["0.0.0.0", 8], ["10.0.0.0", 8], ["100.64.0.0", 10], ["127.0.0.0", 8], ["169.254.0.0", 16], ["172.16.0.0", 12],
  ["192.0.0.0", 16], ["192.168.0.0", 16], ["198.18.0.0", 15], ["224.0.0.0", 3],
] as const) v4.addSubnet(net, bits, "ipv4");
const v6 = new BlockList();
// Loopback, unspecified and old IPv4-compatible (::/96), NAT64, discard, 6to4, unique-local, link-local, site-local, multicast.
for (const [net, bits] of [
  ["::", 96], ["64:ff9b::", 96], ["100::", 64], ["2002::", 16], ["fc00::", 7], ["fe80::", 10], ["fec0::", 10], ["ff00::", 8],
] as const) v6.addSubnet(net, bits, "ipv6");

/** True for addresses a webhook must never reach: loopback, private, link-local, CGNAT, multicast, reserved. */
export function isPrivateAddress(ip: string): boolean {
  const family = isIP(ip);
  if (family === 4) return v4.check(ip, "ipv4");
  if (family !== 6) return true;
  let host: string;
  // One spelling per address: "::ffff:127.0.0.1" and "::ffff:7f00:1" are the same loopback address.
  try { host = new URL(`http://[${ip}]/`).hostname.slice(1, -1); } catch { return true; }
  const mapped = /^::ffff:([0-9a-f]{1,4}):([0-9a-f]{1,4})$/.exec(host);
  if (mapped) {
    const [hi, lo] = [parseInt(mapped[1]!, 16), parseInt(mapped[2]!, 16)];
    return v4.check([hi >> 8, hi & 255, lo >> 8, lo & 255].join("."), "ipv4");
  }
  return v6.check(host, "ipv6");
}

export type Resolve = (host: string) => Promise<string[]>;
export const resolveAll: Resolve = async (h) => (isIP(h) ? [h] : (await lookup(h, { all: true })).map((a) => a.address));

/**
 * The name lookup used by the connection itself. Checking a name and then connecting to it are two
 * lookups, and DNS can answer differently in between (rebinding). Here the address that was checked
 * is the address that gets connected to.
 */
export function publicLookup(resolve: Resolve = resolveAll): LookupFunction {
  return (host, options, cb) => {
    resolve(host).then(
      (addrs) => {
        if (!addrs.length || addrs.some(isPrivateAddress)) return cb(new Error("the host resolves to a private address"), "", 4);
        const list = addrs.map((address) => ({ address, family: isIP(address) }));
        if (options.all) cb(null, list);
        else cb(null, list[0]!.address, list[0]!.family);
      },
      (e: Error) => cb(e, "", 4),
    );
  };
}

export type SendHook = (url: string, headers: Record<string, string>, body: string) => Promise<number>;

const TIMEOUT_MS = 5_000;

/** POSTs over HTTPS to a public address only, never follows a redirect, and returns the status. */
export function postPublic(resolve?: Resolve): SendHook {
  return (url, headers, body) => new Promise((ok, fail) => {
    const host = new URL(url).hostname.replace(/^\[|\]$/g, "");
    // Node skips the lookup for a literal IP address, so check it here.
    if (isIP(host) && isPrivateAddress(host)) return fail(new Error("the host resolves to a private address"));
    const req = request(url, {
      method: "POST",
      headers: { ...headers, "content-length": String(Buffer.byteLength(body)) },
      lookup: publicLookup(resolve),
      agent: false,
      signal: AbortSignal.timeout(TIMEOUT_MS),
    }, (res) => {
      res.destroy(); // only the status matters
      ok(res.statusCode ?? 0);
    });
    req.on("error", fail);
    req.end(body);
  });
}

/** The same over fetch, for local runs (http://127.0.0.1) and tests. */
export const postWithFetch = (f: typeof fetch): SendHook => async (url, headers, body) =>
  (await f(url, { method: "POST", redirect: "manual", signal: AbortSignal.timeout(TIMEOUT_MS), headers, body })).status;
