# Evidence

Every claim here can be checked on [stellar.expert (testnet)](https://stellar.expert/explorer/testnet). Only transaction hashes and public proof outputs appear here. No real bank email, account number or name is ever committed.

## Contracts (Stellar testnet)

Current ids are in [`deployments/testnet.json`](../deployments/testnet.json).

| Contract | Id |
|---|---|
| nfa_verifier | `CDQKPXRZM5H6NMRNN5WBJM3S5RBREXCNK2ZDHGCPXH3LYRWB5IFCWHH3` |
| nfa_registry | `CDLIJBI3NTT3WIT54ZUHAWQSZ5OIN2RDHPR4MWGBD4WKDF3J4TS3H6Y6` |
| nfa_escrow | `CAKEY2ZZKY4QSKKMJJF6SWMWZJDXAL4MVPKO4WI35RZ3ZFQRZRGFKWBH` |
| nfa_arbitration | `CCUVSGXDMQADJP7XUPXOBH6A7BOXBJPD6VBBRWQ5UV6X5YMZWYMTRSZF` |
| USDC (Circle testnet, SAC) | `CBIELTK6YBZJU5UP2WWQEUCYKLPU6AUNZ2BQ4WWFEIE3USCIHMXQDAMA` |

Superseded: escrow `CCT2KGSONA7UW7EEAK53B3P32TVKJGPC7WMB57ICEUSECJ235R34OAYX` and its arbitration `CDYG4K2GX6TUV2KJSTUMTBICAN23AFRONR6EHRBZ6KNSJMGLITXUERWH` had the PRNG footprint bug (D-014). Its test funds were withdrawn (`34991b7a…`, `9ddfd5b3…`) and the verifier stopped accepting it as a consumer (`108019be…`).

## Gate 1: a TESTBANK alert proof verified on Stellar testnet

| Step | Tx |
|---|---|
| Circuit `tb_credit` activated in nfa_verifier (after the timelock) | `485fd351dd53682fc73fe8f90f658a6d3b752f726ea7002c81148ee04fe18913` |
| Real proof of a DKIM-signed TESTBANK credit alert verified on-chain (₦50,013.00, account ****3456, ref NFA-7F3K2Q) | `91fce226a713ac61bda6a5ab0ba913cbf909830f0c259c43ed370a2522332500` |

## TESTBANK key in the registry (timelocked)

| Step | Tx |
|---|---|
| `propose_key` TESTBANK (`alerts.testbank.nfa` / `testbank.nfa`, selector `nfa2026`) | `03522fd1…` (see deploy log) |
| `execute_key` after 300 s | `3420465825f7aa268309caf2888430286d03be9b0f2da0c0ab78edd46b75ce1c` |

## Full buy flow on testnet: alert → proof → USDC released

Run with `pnpm --filter @nofakealert/scripts e2e:testnet` on 2026-12-15. Fresh testnet accounts; real Circle testnet USDC; a fresh TESTBANK alert signed for the amount the contract chose; proved natively; relayed by the Teller key (which has no power over funds).

| Step | Tx |
|---|---|
| `create_ad` (ad 1, Teller mode) | `c938422f70c5fb4abd53e085cd5069dc5a11c50871b348de49fab9f4dc51170b` |
| `deposit_liquidity` 50 USDC | `d4a299480efcca321f8305f5de5f17e10c10fe6c71792602adc2096575892cf2` |
| `deposit_bond_reserve` 5 USDC | `1cabe5c451a92b923136035214851879fc19ac9dc352b3a086d0e7e6e08732b3` |
| Teller `heartbeat` | `54434de1c48f8cef8b5b3e0fe26144e4c375d6536b13033cf49bb987e6fd2fbc` |
| `take_ad` 31.25 USDC → deal 1, contract-chosen amount ₦50,190.00, ref NFA-KKMMZG | `978d99bb2a7a3ebb5fd5c96894e4d844ac53b252f980597add95ea6384370c80` |
| `release_with_proof` → deal Released, buyer +31.25 USDC, 19 s after the alert was signed | `21fb234cde1a2fc02e028ae9553ea132a64268d39969aaf7fc326f69edbecb87` |

## Real bank proof

Not yet. It waits on Gate 0 (the owner checks real GTBank/Opay alert headers). When it exists, only the transaction hash and public outputs go here.
