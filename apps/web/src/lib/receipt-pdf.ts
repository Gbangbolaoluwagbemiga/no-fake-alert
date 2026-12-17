import { PDFDocument, StandardFonts, rgb } from "pdf-lib";

export interface ReceiptFacts {
  dealId: string;
  usdc: string;
  /** Asset symbol, e.g. USDC or EURC. */
  asset?: string;
  nairaKobo: bigint;
  bank: string;
  last4: string;
  reference: string | null;
  payer: string;
  releaseTx: string | null;
  nullifier: string | null;
  circuit: string;
  escrow: string;
  releasedAfter: string | null;
  url: string;
  explorerTx: string | null;
}

/** "NGN 50,013.00": the standard PDF fonts can't draw the naira sign. Integer maths only. */
export const ngn = (kobo: bigint) => `NGN ${(kobo / 100n).toLocaleString("en-US")}.${(kobo % 100n).toString().padStart(2, "0")}`;

/**
 * A one-page A4 receipt for a released deal: what was proven, what was never sent or published, and the
 * transaction anyone can check. Only on-chain facts go in; nothing from the email does.
 */
export async function receiptPdf(f: ReceiptFacts): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  doc.setTitle(`No Fake Alert proof receipt, deal #${f.dealId}`);
  doc.setSubject("Proof that a naira bank alert was verified on Stellar");
  doc.setProducer("No Fake Alert");
  const page = doc.addPage([595, 842]);
  const font = await doc.embedFont(StandardFonts.Helvetica);
  const bold = await doc.embedFont(StandardFonts.HelveticaBold);
  const mono = await doc.embedFont(StandardFonts.Courier);
  const green = rgb(0.09, 0.6, 0.35);
  const grey = rgb(0.4, 0.42, 0.45);
  const ink = rgb(0.07, 0.09, 0.1);
  let y = 780;
  const text = (s: string, x: number, size = 11, f2 = font, color = ink) => page.drawText(s, { x, y, size, font: f2, color });

  text("No Fake Alert", 50, 13, bold, green);
  text("PROOF RECEIPT", 450, 10, bold, grey);
  y -= 46;
  text(`${f.usdc} ${f.asset ?? "USDC"}`, 50, 30, bold);
  page.drawRectangle({ x: 430, y: y - 4, width: 115, height: 32, borderColor: green, borderWidth: 2 });
  page.drawText("VERIFIED", { x: 450, y: y + 6, size: 15, font: bold, color: green });
  y -= 22;
  text(`Deal #${f.dealId} released to ${f.payer.slice(0, 6)}...${f.payer.slice(-6)}${f.releasedAfter ? `, ${f.releasedAfter} after it opened` : ""}.`, 50, 11, font, grey);
  y -= 16;
  text("Released because the payee's bank alert email was proven on Stellar.", 50, 11, font, grey);

  y -= 40;
  text("PROVEN", 50, 10, bold, green);
  y -= 20;
  const rows: Array<[string, string]> = [
    ["Bank", f.bank],
    ["Alert type", "Credit (money received)"],
    ["Amount", `${ngn(f.nairaKobo)} exactly`],
    ["Paid to", `account ****${f.last4}, the deal's recipient`],
    ["Reference", f.reference ?? "-"],
    ["Dated", "after the deal was opened"],
  ];
  for (const [k, v] of rows) { text(k, 50, 11, font, grey); text(v, 160, 11); y -= 20; }

  y -= 14;
  text("NEVER SENT OR PUBLISHED", 50, 10, bold, grey);
  y -= 20;
  for (const h of ["The email body and every other header", "The recipient's email address (only a salted hash)", "The sender's account number", "Balances and other transactions"]) {
    text(`-  ${h}`, 50, 11, font, grey);
    y -= 18;
  }

  y -= 18;
  text("CHECK IT YOURSELF (STELLAR TESTNET)", 50, 10, bold, grey);
  y -= 20;
  const onchain: Array<[string, string]> = [
    ["Release tx", f.releaseTx ?? "-"],
    ["Nullifier", f.nullifier ?? "-"],
    ["Circuit", f.circuit],
    ["Escrow", f.escrow],
  ];
  for (const [k, v] of onchain) {
    text(k, 50, 10, font, grey);
    for (const line of v.match(/.{1,64}/g) ?? ["-"]) { text(line, 160, 9, mono); y -= 13; }
    y -= 5;
  }
  if (f.explorerTx) { text(f.explorerTx, 50, 8, font, green); y -= 14; }
  text(f.url, 50, 8, font, green);

  page.drawText("Testnet receipt. Every value above can be checked on stellar.expert; nothing from the email is included.", { x: 50, y: 50, size: 8, font, color: grey });
  return doc.save();
}
