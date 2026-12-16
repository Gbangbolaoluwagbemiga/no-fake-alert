# @nofakealert/bank-templates

One definition per supported bank alert. Each says:
- which DKIM domain and `From:` domain to trust;
- how the template binds the recipient (`ToAddress` or `BodyAccount`, T30);
- which circuit proves it;
- how to parse its signed Subject, with a strict regex that returns `null` for anything else.

Supported today: TestBank credit and debit (fictional, for the demo). Real banks are added only
after a real alert's headers pass the checks in [docs/ADD_A_BANK.md](../../docs/ADD_A_BANK.md);
see [docs/BANKS.md](../../docs/BANKS.md) for the matrix.

`src/names.ts` normalises names for the KYC name match (T19):
- uppercase, strip punctuation, sort the tokens;
- `compareNames` returns match / partial / mismatch;
- a mismatch holds the trade for review and never rejects it outright.
