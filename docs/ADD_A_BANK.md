# Add your bank in 10 minutes

You can find out in about 10 minutes whether a bank's alert emails can be proven. Getting it
live takes longer: a template, a circuit and two timelocked registrations.

**Privacy first.** Every command here runs on your machine. Your email is never uploaded,
pasted into an issue or committed. The repo ignores `*.eml` outside `fixtures/testbank/`.
Keep real alerts somewhere like `~/nfa-private/`.

**No terminal?** Load the alert on [/verify](https://no-fake-alert.vercel.app/verify) under "Use my
email" and press "Check if this bank can be added". It runs the same checks in your browser. Only the
signing domain's public key is looked up, in public DNS through Cloudflare.

## 1. Save one alert (1 minute)

In Gmail, open a credit alert, then choose **⋮ → Show original → Download original**. Save it
as `~/nfa-private/mybank-credit.eml`. Do the same for a debit alert if you have one.

## 2. Test it (1 minute)

```sh
pnpm --filter @nofakealert/template-kit nfa template test ~/nfa-private/mybank-credit.eml --dns
```

`--dns` fetches only the bank's public DKIM key (`<selector>._domainkey.<domain>`), so the key
size can be checked. Leave it out to work fully offline, or pass `--key key.pem` instead.
`--json` prints a report with the Subject, From and To removed.

The report covers:

| Check | Why it matters |
|---|---|
| DKIM `d=`, `s=`, `a=`, `c=` | The signing domain gets pinned in the registry. `a=` must be `rsa-sha256`. |
| `d=` is the bank's own domain | Shared provider domains (amazonses.com, sendgrid.net, mailgun.org…) are rejected (T27). |
| `l=` absent | A body-length tag lets anyone append unsigned text (T4). |
| `h=` covers from, subject and date (and to) | Unsigned headers can be edited. If `date` isn't signed, the signed body must show the time, as Opay's does. `to` is needed for ToAddress binding (T30). |
| No duplicate From/Subject/Date/To | Duplicates are a known DKIM confusion trick (T5). |
| Signature verifies locally | The key, the canonicalization and the body hash all check out. |
| Amount, type and masked account in the signed Subject | If they are there, a header-only proof works: fast and cheap. |
| Binding method | `ToAddress` (signed To: is your address) or `BodyAccount` (signed body shows the account digits). If `To:` isn't signed and the digits are masked, the holder's name plus the visible digits can work: see `circuits/zenith_credit` (D-049). |

The exit code is `0` for SUPPORTABLE and `2` for NOT SUPPORTABLE, so the check can run in a
script.

## 3. Record the result (2 minutes)

Add a row to [`docs/BANKS.md`](BANKS.md) with **only** the header facts: the `d=` domain,
selector, key size, binding and proof path. Never add account numbers, names, amounts or
the email itself. If the bank is not supportable, still add the row with the reason. A clear
"no, because the bank signs with amazonses.com" helps the next person.

## 4. Build the template and circuit (the longer part)

1. **Template:** add a `BankTemplate` to
   [`packages/bank-templates/src/index.ts`](../packages/bank-templates/src/index.ts). It needs
   the bank id, kind, circuit name, both domains, binding, max header length, key bits, and a
   strict `parseSubject` regex that returns `null` for anything that isn't this alert.
2. **Circuit:** copy `circuits/testbank_credit` to `circuits/<bank>_credit` and add it to
   `circuits/Nargo.toml`. Change only the Subject layout parsing. DKIM, the no-`l=` rule, `h=`
   coverage, duplicate headers, the domains and the date are all handled by `circuits/lib`,
   and each one already has negative tests. Use `verify_dkim_1024` if the key is 1024-bit, and
   mark the bank as weaker in BANKS.md.
3. **Tests:** at least one valid case and one tampered case. Write them with a synthetic email
   in the bank's layout, signed by TestBank's key, never a real email:
   `nargo test --package <bank>_credit`.
4. **Real proof, locally:** `pnpm --filter @nofakealert/scripts prove-fixture ~/nfa-private/mybank-credit.eml`
   (point its template import at yours). The proof and its public outputs contain no inbox content (T20). Only the
   transaction hash goes into `docs/EVIDENCE.md`.

## 5. Register on-chain (timelocked, admin only)

Both registries are timelocked (48 h on mainnet, short on testnet; see DECISIONS.md), so a
malicious change is visible before it takes effect (T13).

```sh
# Key entry: hashes computed exactly as the circuit computes them
pnpm --filter @nofakealert/scripts registry-entry --key mybank.dkim.txt \
  --dkim-domain alerts.mybank.com --from-domain mybank.com --selector s1 \
  --binding ToAddress --kinds credit
stellar contract invoke --network testnet --source nfa-deployer --id <REGISTRY> \
  -- propose_key --bank_id MYBANK --entry '<json from above>'

# Verification key for the circuit
bb write_vk -t evm -b circuits/target/mybank_credit.json -o vk/   # zero-knowledge UltraHonk
stellar contract invoke --network testnet --source nfa-deployer --id <VERIFIER> \
  -- propose_circuit --circuit_id mybank_cr --bank_id MYBANK --kind 0 \
  --binding 0 --proof_system 1 --vk "$(xxd -p vk/vk | tr -d '\n')"
  # kind 0 = credit, binding 0 = ToAddress, proof_system 1 = UltraHonkKeccakZk

# After the timelock, anyone can execute both
stellar contract invoke ... --id <REGISTRY> -- execute_key --proposal_id <n>
stellar contract invoke ... --id <VERIFIER> -- execute_circuit --proposal_id <n>
```

Revoking takes effect immediately (`revoke_key`, `revoke_circuit`). Use it when a bank rotates
or leaks a key (T12).

## Checklist for a pull request

- [ ] `nfa template test` output pasted into the PR **with the Subject/From/To lines removed**
- [ ] BANKS.md row with header facts only
- [ ] Template plus strict Subject parser, with a test for a lookalike Subject that must not match
- [ ] Circuit package with positive and negative `nargo test`s, using no real email
- [ ] `git diff --cached | grep -E '\.eml|S[A-Z2-7]{55}'` is empty
