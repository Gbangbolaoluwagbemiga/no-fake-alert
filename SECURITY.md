# Security policy

No Fake Alert moves money on the strength of a proof, so we take reports seriously, including
ones about the testnet deployment.

## Reporting a vulnerability

- Use GitHub's **private vulnerability reporting** on this repository (Security → Report a vulnerability).
  Please don't open a public issue for anything exploitable.
- Include what you found, the impact, and steps or a test that reproduces it. A failing test
  against `contracts/` or `circuits/` is the most useful report.
- We acknowledge within 72 hours and aim to ship a fix or mitigation within 14 days for anything
  that can move funds. You'll be credited in the fix's release notes unless you'd rather not be.
- Please don't use real bank emails, real account numbers or other people's data in a report.
  TestBank (`apps/testbank`) can sign any alert you need.

## Scope

| In scope | Examples |
|---|---|
| Contracts | releasing without a valid proof, double release, draining liquidity or bonds, bypassing the registry or nullifier set, admin powers over user funds |
| Circuits | a proof accepted for an edited, unsigned or wrongly-addressed alert; leaking private email content through public outputs |
| Teller | an email or chat message that changes what Teller does with money (T21); leaking email content into logs |
| API / relayer | sponsoring calls outside the allowlist, bypassing rate limits at scale, leaking secrets |
| Web app | anything that makes a user sign something other than what the page shows |

Out of scope: the fictional TestBank's key being public (it is a test key by design, D-006),
volumetric DoS against testnet services, and findings that need a compromised user device.

## What we already defend against

`docs/THREAT_MODEL.md` lists every threat with the test that covers it. Known limits are in the
README under "What's real, what's mocked, what's not done" and in `docs/SECURITY_REVIEW.md`.

## Secrets

The repository must never contain secret keys, `.env` values, tokens or real bank emails. CI and
the pre-commit checklist in `AGENTS.md` grep for them. If you find one in the history, report it
privately as above.
