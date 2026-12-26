import { nairaToKobo, type SubjectCreditTemplate } from "@nofakealert/bank-templates";
import { buildCreditInputs, type AlertFacts, type CreditCircuitInputs } from "./inputs";

type HeaderInputs = "header" | "modulus" | "redc" | "signature" | "to_salt";
/** Inputs for `access_credit_*` and `zenith_credit_*`: the field positions are one struct. */
export type SubjectCreditCircuitInputs = Pick<CreditCircuitInputs, HeaderInputs> & {
  fields: Omit<CreditCircuitInputs, HeaderInputs | "name_len" | "name_salt">;
};

/** Builds the inputs for a credit alert whose Subject is fixed bank text around the amount. */
export function buildSubjectCreditInputs(eml: string, template: SubjectCreditTemplate, modulus: bigint, salts: { to: bigint }): { inputs: SubjectCreditCircuitInputs; facts: AlertFacts } {
  const { inputs, facts } = buildCreditInputs(eml, template, modulus, { to: salts.to, name: 0n }, (printed) =>
    nairaToKobo(printed.includes(",") ? printed : printed.replace(/\B(?=(\d{3})+\.)/g, ",")));
  const { header, modulus: m, redc, signature, to_salt, name_len: _len, name_salt: _salt, ...fields } = inputs;
  return { inputs: { header, modulus: m, redc, signature, to_salt, fields }, facts };
}
