# nfa-interface

Accept a Nigerian bank transfer in your Soroban contract, proven by the bank's own signed email.

`verify_naira_payment()` checks a proof of a bank's DKIM-signed alert email against what
your contract expects: bank, alert kind, exact amount in kobo, who was paid, when, and the
optional reference. It checks the proof with `nfa-verifier`, the bank's key and both pinned
domains with `nfa-registry`, and that the alert hasn't been used before.

```toml
[dependencies]
nfa-interface = { git = "https://github.com/Gbangbolaoluwagbemiga/no-fake-alert", package = "nfa-interface" }
```

## Example: release a milestone once the client's naira transfer is proven

```rust
use nfa_interface::{verify_naira_payment, AlertKind, Expected, VerifierClient};

pub fn release_milestone(env: Env, id: u32, circuit: Symbol, proof: Bytes, inputs: Vec<BytesN<32>>) {
    let m: Milestone = env.storage().persistent().get(&id).unwrap();
    let expected = Expected {
        bank_id: m.bank_id.clone(),                       // e.g. "GTBANK"
        kind: AlertKind::Credit,                          // the freelancer's credit alert
        amount_kobo: m.naira_kobo,                        // exact amount, e.g. 5_001_300 = N50,013.00
        not_before: m.created_at,                         // alert must be newer than the milestone
        recipient_email_hash: Some(m.alert_email_hash.clone()), // salted hash of the freelancer's alert inbox
        recipient_last4: m.account_last4,
        recipient_name_hash: None,
        reference: m.reference.clone(),                   // zero in the alert is accepted (truncated narration)
    };
    let facts = verify_naira_payment(&env, &m.verifier, &m.registry, &circuit, &proof, &inputs, &expected)
        .unwrap_or_else(|e| panic_with_error!(&env, e));
    VerifierClient::new(&env, &m.verifier).consume_nullifier(&env.current_contract_address(), &facts.nullifier);
    token::Client::new(&env, &m.asset).transfer(&env.current_contract_address(), &m.freelancer, &m.amount);
}
```

Your contract must be allowlisted as a nullifier consumer (`nfa-verifier.set_consumer`) so
that one alert can never pay twice across *all* contracts using No Fake Alert.

## What a proof establishes (`PaymentFacts`)

| Field | Meaning |
|---|---|
| `bank_id`, `kind`, `binding` | Which registered circuit proved it: bank, credit/debit, how the recipient is bound |
| `key_hash`, `dkim_domain_hash`, `from_domain_hash` | The bank key and domains (checked against the registry) |
| `to_hash` | Poseidon2(recipient's alert address, their salt) |
| `nullifier` | Hash of the DKIM signature: one per email |
| `amount_kobo`, `timestamp`, `reference` | From the signed Subject and Date |
| `account_last4` | Credited account digits, if the template shows them |
| `recipient_last4`, `recipient_name_hash`, `session_id_hash` | Debit alerts only |
| `sender_name_hash` | Credit alerts: salted hash of the payer's name |

## Errors (`PaymentError`)

`ProofRejected`, `WrongBank`, `WrongKind`, `KeyNotValid`, `WrongAmount`, `TooEarly`,
`RecipientNotBound`, `WrongRecipient`, `WrongReference`, `AlreadyUsed`. Each is a distinct
code (101–110) so apps can show a precise message.

## Limits

Proofs are zero-knowledge UltraHonk (`UltraKeccakZKFlavor`): the email never leaves the prover's
machine and the proof reveals nothing beyond its public outputs. The upstream verifier's ZK code
is newer than its audit and unaudited. `CircuitInfo.proof_system` says which system each
circuit uses (`docs/DECISIONS.md` D-028).
