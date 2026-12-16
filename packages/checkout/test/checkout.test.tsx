import { describe, expect, it } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { formatKobo, groupAccount, instructions, PayWithNaira, splitPublicInputs, validateRequest, type NairaPaymentRequest } from "../src/index";

const req: NairaPaymentRequest = {
  amountKobo: 5_001_300n,
  reference: "NFA-7F3K2Q",
  payee: { bank: "TestBank", accountName: "IKORODU COMMUNITY SCHOOL", accountNumber: "0001237788" },
};

describe("checkout core", () => {
  it("formats exact kobo amounts with integer maths", () => {
    expect(formatKobo(5_001_300n)).toBe("₦50,013.00");
    expect(formatKobo(99n)).toBe("₦0.99");
    expect(formatKobo(123_456_789_01n)).toBe("₦123,456,789.01");
    expect(() => formatKobo(-1n)).toThrow();
  });
  it("groups NUBANs for reading", () => {
    expect(groupAccount("0001237788")).toBe("000 123 7788");
  });
  it("refuses requests a host could get wrong", () => {
    expect(validateRequest(req)).toBeNull();
    expect(validateRequest({ ...req, amountKobo: 0n })).toMatch(/greater than zero/);
    expect(validateRequest({ ...req, reference: "pay me" })).toMatch(/NFA-/);
    expect(validateRequest({ ...req, payee: { ...req.payee, accountNumber: "12345" } })).toMatch(/10 digits/);
  });
  it("tells the payer to send the exact amount and never to use a screenshot", () => {
    const text = instructions(req).join(" ");
    expect(text).toContain("exactly ₦50,013.00 (not rounded)");
    expect(text).toContain("NFA-7F3K2Q");
    expect(text).toMatch(/Screenshots are never accepted/);
  });
  it("splits public inputs into 32-byte fields", () => {
    expect(splitPublicInputs(new Uint8Array(14 * 32)).length).toBe(14);
    expect(() => splitPublicInputs(new Uint8Array(33))).toThrow();
  });
});

describe("PayWithNaira", () => {
  it("renders the exact amount, account, reference and both settle paths", () => {
    const html = renderToStaticMarkup(<PayWithNaira request={req} onPaid={async () => ({ tx: "ab" })} prove={async () => ({ proof: new Uint8Array(), publicInputs: new Uint8Array() })} submit={async () => "ab"} paidLabel="Pay with TestBank" />);
    expect(html).toContain("₦50,013.00");
    expect(html).toContain("000 123 7788");
    expect(html).toContain("NFA-7F3K2Q");
    expect(html).toContain("Pay with TestBank");
    expect(html).toContain("It stays on this device");
    expect(html).toContain('data-nfa-checkout="awaiting_payment"');
  });
  it("shows a misconfiguration instead of wrong payment details", () => {
    const html = renderToStaticMarkup(<PayWithNaira request={{ ...req, reference: "x" }} />);
    expect(html).toContain("Checkout misconfigured");
    expect(html).not.toContain("000 123 7788");
  });
});
