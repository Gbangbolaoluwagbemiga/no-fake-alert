/** One header field exactly as it appears in the message, folding included, without the final CRLF. */
export interface RawHeader {
  name: string;
  raw: string;
}

export interface ParsedMessage {
  headers: RawHeader[];
  body: string;
}

/**
 * Normalises line endings to CRLF. Gmail's "Show original" copy-paste and most files saved
 * on macOS/Linux use bare LF; DKIM hashes are computed over CRLF.
 */
export function normalizeLineEndings(eml: string): string {
  return eml.replace(/\r\n/g, "\n").replace(/\r/g, "\n").replace(/\n/g, "\r\n");
}

/** Splits an RFC 5322 message into header fields (with continuation lines kept) and body. */
export function parseMessage(eml: string): ParsedMessage {
  const text = normalizeLineEndings(eml);
  const split = text.indexOf("\r\n\r\n");
  const head = split === -1 ? text : text.slice(0, split);
  const body = split === -1 ? "" : text.slice(split + 4);
  const headers: RawHeader[] = [];
  for (const line of head.split("\r\n")) {
    if (line === "") continue;
    if ((line.startsWith(" ") || line.startsWith("\t")) && headers.length > 0) {
      const last = headers[headers.length - 1]!;
      last.raw += "\r\n" + line;
      continue;
    }
    const colon = line.indexOf(":");
    if (colon <= 0) throw new Error("malformed header line");
    headers.push({ name: line.slice(0, colon).trim().toLowerCase(), raw: line });
  }
  return { headers, body };
}

/** Header value with folding removed, as a person would read it. */
export function headerValue(h: RawHeader): string {
  return h.raw.slice(h.raw.indexOf(":") + 1).replace(/\r\n(?=[ \t])/g, "").trim();
}
