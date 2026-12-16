import { useCallback, useState, type CSSProperties } from "react";
import { formatKobo, groupAccount, instructions, validateRequest, type CheckoutStatus, type NairaPaymentRequest, type NairaProof } from "./core";

export interface PayWithNairaProps {
  request: NairaPaymentRequest;
  /**
   * Proves a pasted/uploaded alert email in the payer's browser. Omit to hide the upload path
   * (e.g. when the payee's Teller proves the credit alert automatically).
   */
  prove?: (eml: string) => Promise<NairaProof>;
  /** Submits a proof to the host's contract (which calls verify_naira_payment). Returns the tx hash. */
  submit?: (p: NairaProof) => Promise<string>;
  /** Hosted settlement, e.g. "I've paid" when the payee's Teller watches their inbox. Returns the tx hash. */
  onPaid?: () => Promise<{ tx: string; detail?: string }>;
  /** Label for the onPaid button (a demo may say "Pay with TestBank"). */
  paidLabel?: string;
  explorerTx?: (hash: string) => string;
  onSettled?: (tx: string) => void;
  /** Visual tokens; the widget has no CSS framework dependency. */
  theme?: { accent?: string; radius?: string; font?: string; surface?: string; text?: string; muted?: string };
}

/**
 * "Pay with Naira": shows exact bank-transfer instructions and settles only when a
 * zero-knowledge proof of the bank's DKIM-signed alert verifies on Stellar. The email is
 * handed to `prove` in the browser and never uploaded by this component.
 */
export function PayWithNaira({ request, prove, submit, onPaid, paidLabel = "I've paid", explorerTx, onSettled, theme = {} }: PayWithNairaProps) {
  const [status, setStatus] = useState<CheckoutStatus>({ step: "awaiting_payment" });
  const [copied, setCopied] = useState<string | null>(null);
  const invalid = validateRequest(request);
  const t = { accent: "#16a34a", radius: "14px", font: "inherit", surface: "#ffffff", text: "#0f172a", muted: "#64748b", ...theme };

  const copy = useCallback(async (label: string, value: string) => {
    try {
      await navigator.clipboard.writeText(value);
      setCopied(label);
      setTimeout(() => setCopied(null), 1500);
    } catch {
      setCopied(null);
    }
  }, []);

  const settle = useCallback(async (work: () => Promise<{ tx: string; detail?: string }>) => {
    try {
      const r = await work();
      setStatus({ step: "settled", tx: r.tx, ...(r.detail ? { detail: r.detail } : {}) });
      onSettled?.(r.tx);
    } catch (e) {
      setStatus({ step: "error", message: e instanceof Error ? e.message : String(e) });
    }
  }, [onSettled]);

  const fromFile = useCallback(async (file: File) => {
    if (!prove || !submit) return;
    await settle(async () => {
      setStatus({ step: "proving", startedAt: Date.now() });
      const p = await prove(await file.text());
      setStatus({ step: "submitting" });
      return { tx: await submit(p) };
    });
  }, [prove, submit, settle]);

  const box: CSSProperties = { fontFamily: t.font, background: t.surface, color: t.text, borderRadius: t.radius, border: "1px solid rgba(100,116,139,.25)", padding: 20, maxWidth: 440 };
  const row: CSSProperties = { display: "flex", justifyContent: "space-between", alignItems: "center", gap: 12, padding: "10px 0", borderTop: "1px solid rgba(100,116,139,.15)" };
  const btn: CSSProperties = { background: t.accent, color: "#fff", border: 0, borderRadius: `calc(${t.radius} - 4px)`, padding: "12px 16px", fontWeight: 600, width: "100%", cursor: "pointer" };
  const small: CSSProperties = { fontSize: 12, color: t.muted };
  const copyBtn = (label: string, value: string) => (
    <button type="button" onClick={() => copy(label, value)} style={{ ...small, background: "none", border: "1px solid rgba(100,116,139,.3)", borderRadius: 8, padding: "4px 8px", cursor: "pointer" }} aria-label={`Copy ${label}`}>
      {copied === label ? "Copied" : "Copy"}
    </button>
  );

  if (invalid) return <div role="alert" style={box}>Checkout misconfigured: {invalid}</div>;

  const busy = status.step === "proving" || status.step === "submitting";
  return (
    <section style={box} aria-label="Pay with Naira" data-nfa-checkout={status.step}>
      <div style={{ ...small, textTransform: "uppercase", letterSpacing: ".08em" }}>Pay with Naira · proof-verified</div>
      <div style={{ fontSize: 30, fontWeight: 700, margin: "6px 0 12px" }}>{formatKobo(request.amountKobo)}</div>
      <div style={row}><span style={small}>Bank</span><strong>{request.payee.bank}</strong></div>
      <div style={row}><span style={small}>Account name</span><strong>{request.payee.accountName}</strong></div>
      <div style={row}><span style={small}>Account number</span><span><strong style={{ fontFamily: "ui-monospace, monospace", marginRight: 8 }}>{groupAccount(request.payee.accountNumber)}</strong>{copyBtn("account number", request.payee.accountNumber)}</span></div>
      <div style={row}><span style={small}>Narration</span><span><strong style={{ fontFamily: "ui-monospace, monospace", marginRight: 8 }}>{request.reference}</strong>{copyBtn("reference", request.reference)}</span></div>
      <div style={row}><span style={small}>Exact amount</span><span><strong style={{ marginRight: 8 }}>{formatKobo(request.amountKobo)}</strong>{copyBtn("amount", (request.amountKobo / 100n).toString() + "." + (request.amountKobo % 100n).toString().padStart(2, "0"))}</span></div>
      <ol style={{ ...small, paddingLeft: 18, margin: "12px 0" }}>{instructions(request).map((s) => <li key={s} style={{ margin: "4px 0" }}>{s}</li>)}</ol>

      {status.step === "settled" ? (
        <div role="status" style={{ background: "rgba(22,163,74,.1)", borderRadius: 10, padding: 12 }}>
          <strong>Payment proven on Stellar.</strong>{status.detail ? ` ${status.detail}` : ""}
          <div style={small}>{explorerTx ? <a href={explorerTx(status.tx)} target="_blank" rel="noreferrer">View transaction</a> : status.tx}</div>
        </div>
      ) : (
        <div style={{ display: "grid", gap: 8 }}>
          {onPaid && <button type="button" style={{ ...btn, opacity: busy ? 0.6 : 1 }} disabled={busy} onClick={() => settle(async () => { setStatus({ step: "proving", startedAt: Date.now() }); return onPaid(); })}>{busy ? "Proving the bank alert…" : paidLabel}</button>}
          {prove && submit && (
            <label style={{ ...small, display: "block", textAlign: "center", cursor: busy ? "default" : "pointer", border: "1px dashed rgba(100,116,139,.4)", borderRadius: 10, padding: 10 }}>
              {busy ? "Working…" : "Or prove it yourself: choose the alert email (.eml). It stays on this device."}
              <input type="file" accept=".eml,message/rfc822,text/plain" hidden disabled={busy} onChange={(e) => { const f = e.target.files?.[0]; if (f) void fromFile(f); }} />
            </label>
          )}
          {status.step === "error" && <div role="alert" style={{ color: "#b91c1c", fontSize: 13 }}>{status.message}</div>}
        </div>
      )}
    </section>
  );
}
