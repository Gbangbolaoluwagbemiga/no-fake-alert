import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { DISABLED_REPLY, MAX_EML_BYTES, NOT_MERCHANT_REPLY, SCREENSHOT_REPLY, screenUpload, submitEml } from "../src/telegram-eml";

const root = join(__dirname, "../../..");
const fixture = readFileSync(join(root, "fixtures/testbank/credit-50013.eml"));
const on = { enabled: true, merchantChatId: "42" };
const eml = { chatId: "42", fileName: "alert.eml", fileSize: 4000 };

describe("forwarding an .eml to the Telegram bot (opt-in)", () => {
  it("is off by default and says why (the email would pass through Telegram)", () => {
    expect(screenUpload(eml, { ...on, enabled: false })).toEqual({ accept: false, reply: DISABLED_REPLY });
    expect(DISABLED_REPLY).toMatch(/Telegram's servers/);
  });
  it("accepts only the merchant's own chat", () => {
    expect(screenUpload({ ...eml, chatId: "99" }, on)).toEqual({ accept: false, reply: NOT_MERCHANT_REPLY });
  });
  it("answers a screenshot with why it can't be proven", () => {
    expect(screenUpload({ chatId: "42", fileName: "alert.png", mimeType: "image/png" }, on).reply).toBe(SCREENSHOT_REPLY);
    expect(screenUpload({ chatId: "42", fileName: "receipt.pdf" }, on).reply).toBe(SCREENSHOT_REPLY);
  });
  it("accepts .eml by name or by message/rfc822 type, and refuses oversize files", () => {
    expect(screenUpload(eml, on).accept).toBe(true);
    expect(screenUpload({ chatId: "42", fileName: "x", mimeType: "message/rfc822" }, on).accept).toBe(true);
    expect(screenUpload({ ...eml, fileSize: MAX_EML_BYTES + 1 }, on).accept).toBe(false);
  });
  it("hands a signed alert to the pipeline unchanged", () => {
    let got = "";
    const reply = submitEml(new Uint8Array(fixture), (e) => { got = e; return "job-1234abcd"; });
    expect(got).toBe(fixture.toString("utf8"));
    expect(reply).toMatch(/Proving on this machine/);
  });
  it("never submits an email without a DKIM signature", () => {
    let called = false;
    const unsigned = fixture.toString("utf8").replace(/^DKIM-Signature:/im, "X-Removed:");
    const reply = submitEml(new TextEncoder().encode(unsigned), () => { called = true; return "x"; });
    expect(called).toBe(false);
    expect(reply).toMatch(/no DKIM signature/);
  });
});
