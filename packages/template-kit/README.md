# @nofakealert/template-kit

`nfa template test <file.eml>` checks whether a bank's alert email can be proven by No Fake Alert.
It runs on your machine, and the email is never sent anywhere.

```sh
pnpm --filter @nofakealert/template-kit nfa template test ~/nfa-private/alert.eml --dns
```

- `--dns` looks up only the bank's public DKIM key, to check its size.
- `--key key.pem` uses a key you already have, with no network.
- `--json` prints a machine-readable report with Subject, From and To removed.
- The exit code is `0` if supportable, `2` if not.

It checks:
- each DKIM signature's `d=`, `s=`, `a=`, `c=`, `l=` and `h=`;
- shared-provider domains (T27);
- From/`d=` alignment;
- local RSA and body-hash verification;
- duplicate headers (T5);
- which fields sit in the signed Subject vs the body;
- the recipient binding (`ToAddress` or `BodyAccount`, T30).

The library entry point is `await analyzeEml(eml, keys)`. It uses only WebCrypto, so it runs in Node and in
browsers; the web app's /verify page uses it for banks that aren't supported yet.

See [docs/ADD_A_BANK.md](../../docs/ADD_A_BANK.md) for the full path from "is it supportable?" to a registered circuit.
