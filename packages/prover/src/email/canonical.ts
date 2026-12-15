import type { RawHeader } from "./parse.js";

/** DKIM "relaxed" header canonicalisation (RFC 6376 section 3.4.2). */
export function relaxedHeader(h: RawHeader): string {
  const colon = h.raw.indexOf(":");
  const name = h.raw.slice(0, colon).trim().toLowerCase();
  const value = h.raw
    .slice(colon + 1)
    .replace(/\r\n(?=[ \t])/g, "")
    .replace(/[ \t]+/g, " ")
    .replace(/^ /, "")
    .replace(/ $/, "");
  return `${name}:${value}`;
}

/** DKIM "relaxed" body canonicalisation (RFC 6376 section 3.4.4). */
export function relaxedBody(body: string): string {
  const lines = body.split("\r\n").map((l) => l.replace(/[ \t]+/g, " ").replace(/ $/, ""));
  while (lines.length > 0 && lines[lines.length - 1] === "") lines.pop();
  return lines.length === 0 ? "" : lines.join("\r\n") + "\r\n";
}

/** DKIM "simple" body canonicalisation (RFC 6376 section 3.4.3). */
export function simpleBody(body: string): string {
  let b = body;
  while (b.endsWith("\r\n\r\n")) b = b.slice(0, -2);
  if (b === "") return "\r\n";
  return b.endsWith("\r\n") ? b : b + "\r\n";
}
