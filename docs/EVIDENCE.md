# Evidence

Every claim here can be checked on [stellar.expert (testnet)](https://stellar.expert/explorer/testnet). Only transaction hashes and public proof outputs appear here. No real bank email, account number or name is ever committed.

## Contracts (Stellar testnet)

Current ids are in [`deployments/testnet.json`](../deployments/testnet.json).

| Contract | Id |
|---|---|
| nfa_verifier | `CCFQVQL6U3DLBD5U6TVIJQ3T4GOUVQB4UM57BGSETTSMLWIM4C3HYU2E` (v2, zero-knowledge UltraHonk, since 2026-12-17 08:40; D-028) |
| nfa_verifier v1 (retired) | `CDQKPXRZM5H6NMRNN5WBJM3S5RBREXCNK2ZDHGCPXH3LYRWB5IFCWHH3`: non-hiding UltraHonk (D-001); every proof transaction below dated before 2026-12-17 08:40 was verified here |
| nfa_registry | `CDLIJBI3NTT3WIT54ZUHAWQSZ5OIN2RDHPR4MWGBD4WKDF3J4TS3H6Y6` (unchanged; its changelog carries both TestBank key hashes) |
| nfa_escrow | `CBRCERVBEHC4V4CFGBJYVFMH2Q6TZBVWWKOR24T4AEMFADGEREH5OQPW` (v3, since 2026-12-17 08:40; D-028) |
| nfa_escrow v2 (retired) | `CCXL6WXFEYJA7MQVHLN7CUKN2VGVDQLRUKHNPX3KTGN5VIMUTRCBB4DD`: deals from 2026-12-16 13:20 to 2026-12-17 08:40 (D-024) |
| nfa_escrow v1 (retired) | `CAKEY2ZZKY4QSKKMJJF6SWMWZJDXAL4MVPKO4WI35RZ3ZFQRZRGFKWBH`: the deals and transactions below dated before 13:20 on 2026-12-16 ran here |
| nfa_arbitration | `CC47L66BQTYDMFKE66PLWHRPYMRRQ3DAQLYAB3UG6R6LPP37MWBTPPIG` (v3: `transfer_admin` needs both admins, SECURITY_REVIEW §1) |
| nfa_arbitration v2 (retired) | `CDGXE6U4BFKFLLN5STE3M3MIIKLIPPAGJ5T6OU7M2VUJFIOYMX2W7KLU` |
| nfa_arbitration v1 (retired) | `CCUVSGXDMQADJP7XUPXOBH6A7BOXBJPD6VBBRWQ5UV6X5YMZWYMTRSZF` |
| nfa_match_fund | `CB5OAAB6BSWUC67FHK4W6LP7V6HPMNRZAMUJWNVQRJDWJIDQT55SGBJA` (v2; rounds once, typed `NotConfigured`) |
| nfa_match_fund v1 (retired) | `CANE6EGYGAN6Q5E2SREZNRJX73JSB4HXJ5AKP3LFJAZYGHPCJJNEH2SO` |
| USDC (Circle testnet, SAC) | `CBIELTK6YBZJU5UP2WWQEUCYKLPU6AUNZ2BQ4WWFEIE3USCIHMXQDAMA` |

Superseded: escrow `CCT2KGSONA7UW7EEAK53B3P32TVKJGPC7WMB57ICEUSECJ235R34OAYX` and its arbitration `CDYG4K2GX6TUV2KJSTUMTBICAN23AFRONR6EHRBZ6KNSJMGLITXUERWH` had the PRNG footprint bug (D-014). Its test funds were withdrawn ([`34991b7a…`](https://stellar.expert/explorer/testnet/tx/34991b7af90f768868909963e6eea0815d981d38c4f469937545eab4f1fd066f), [`9ddfd5b3…`](https://stellar.expert/explorer/testnet/tx/9ddfd5b38cf9d287c9e6eac8bd4cbfaf1904be68b4f1e04a3ba7f978c5e26d06)) and the verifier stopped accepting it as a consumer ([`108019be…`](https://stellar.expert/explorer/testnet/tx/108019beabf66b273db492c35593004648a5acd5600690880de5387e51ecc62c)).

## Zero-knowledge release (v3, 2026-12-17; D-028)

Every flow below ran on the v3 contracts with **zero-knowledge** UltraHonk proofs (`UltraKeccakZKFlavor`,
bb 6.1.0), from the production Playwright run of 2026-12-17 (20 of 20 tests passed). The verifier
code for the ZK flavour is newer than its audit and is **unaudited** (docs/VERSIONS.md).

| Step | Tx |
|---|---|
| **Release v3 (D-028).** New escrow allowed to consume alerts on the new verifier | [`f12d4dfebcd44114973afc115693792488a290d87b00249bfcda451d5cc36c30`](https://stellar.expert/explorer/testnet/tx/f12d4dfebcd44114973afc115693792488a290d87b00249bfcda451d5cc36c30) |
| Retired escrow v2 can no longer consume alerts | [`92cb4df821cf8a4f46ae82609ee14926b7efc0866cbc7661f402e6dc96fa34ed`](https://stellar.expert/explorer/testnet/tx/92cb4df821cf8a4f46ae82609ee14926b7efc0866cbc7661f402e6dc96fa34ed) |
| Demo arbiter registered on arbitration v3 | [`d3222e14bc5ecbf03a1711321fd0ff91275a98239bc8c167d5041be20575d928`](https://stellar.expert/explorer/testnet/tx/d3222e14bc5ecbf03a1711321fd0ff91275a98239bc8c167d5041be20575d928) |
| TestBank key hash under the new key encoding proposed (timelock) | [`6f43ecf02b469dc15bb3de4566427674641cf15907deeb9a8d4ef4146dfe3d6b`](https://stellar.expert/explorer/testnet/tx/6f43ecf02b469dc15bb3de4566427674641cf15907deeb9a8d4ef4146dfe3d6b) |
| …executed after the timelock | [`a0a620c60d75ab566028296eb11a58664c7fb5c353e1fe611c2c07ce88858bf4`](https://stellar.expert/explorer/testnet/tx/a0a620c60d75ab566028296eb11a58664c7fb5c353e1fe611c2c07ce88858bf4) |
| Old key encoding revoked (immediate) | [`c2fc826e53c74613d642b9f6b1c429b2ae47fd8dc91e1bf811df79df01c943c2`](https://stellar.expert/explorer/testnet/tx/c2fc826e53c74613d642b9f6b1c429b2ae47fd8dc91e1bf811df79df01c943c2) |
| Circuit `tb_credit` activated as `UltraHonkKeccakZk` (vk SHA-256 `fff96c9c…f881`, derived from source) | [`fba6f26f5d5d21d9ee0d4a5106252e189445dc0a41a55e4817d96a363127ac40`](https://stellar.expert/explorer/testnet/tx/fba6f26f5d5d21d9ee0d4a5106252e189445dc0a41a55e4817d96a363127ac40) |
| Circuit `tb_debit` activated as `UltraHonkKeccakZk` | [`4d48ec047ed4d3343c21968ce616046a2fc4fef95e6b721a236602a7572b5791`](https://stellar.expert/explorer/testnet/tx/4d48ec047ed4d3343c21968ce616046a2fc4fef95e6b721a236602a7572b5791) |
| Match fund v2 allowed to consume alerts | [`fb1bf6ea6563082c61259cb2921c93c7083cdf0d611f3834f18094c8ba322f89`](https://stellar.expert/explorer/testnet/tx/fb1bf6ea6563082c61259cb2921c93c7083cdf0d611f3834f18094c8ba322f89) |
| **Buy flow:** deal opened on the demo desk's ad | [`a97e2cbba19f380d8c02886d5f4bfa45048717f2e67725c423596967d475f960`](https://stellar.expert/explorer/testnet/tx/a97e2cbba19f380d8c02886d5f4bfa45048717f2e67725c423596967d475f960) |
| …released by a zero-knowledge credit-alert proof | [`21c5651dfa05d6682a6e7c11e664a2f1025bdb9cd4779622c846f05f6f91dbbe`](https://stellar.expert/explorer/testnet/tx/21c5651dfa05d6682a6e7c11e664a2f1025bdb9cd4779622c846f05f6f91dbbe) |
| **Passkey buyer:** debit proof → `PaidClaimed` | [`765ed29887e2d24a3877247f9368d8210baad7d04757054a5347407c27e2a4c2`](https://stellar.expert/explorer/testnet/tx/765ed29887e2d24a3877247f9368d8210baad7d04757054a5347407c27e2a4c2) |
| …released by the desk's credit proof | [`048bf8e01f4517e709398ab2f134e248c8c300f041646522ce4edc01169794bf`](https://stellar.expert/explorer/testnet/tx/048bf8e01f4517e709398ab2f134e248c8c300f041646522ce4edc01169794bf) |
| **Sell flow:** passkey seller locks USDC | [`343c79a7d003337fc1d2debe385e7f932f8ad126cb3b991753cb7f93f88bc372`](https://stellar.expert/explorer/testnet/tx/343c79a7d003337fc1d2debe385e7f932f8ad126cb3b991753cb7f93f88bc372) |
| …the desk proves its debit | [`6bb06c881bc5ee10eb331f149804a930e5ab7e05f0af48f457b17f8e6843191a`](https://stellar.expert/explorer/testnet/tx/6bb06c881bc5ee10eb331f149804a930e5ab7e05f0af48f457b17f8e6843191a) |
| …the seller's own credit alert releases | [`220f2b33b9d92698a105bd23fb89a82a1d7466ba5b741a68954198936a8b570c`](https://stellar.expert/explorer/testnet/tx/220f2b33b9d92698a105bd23fb89a82a1d7466ba5b741a68954198936a8b570c) |
| **Merchant onboarding:** a buyer's deal on a new passkey merchant's ad, released by a proof made in the merchant's browser | [`587121f9f11244e887af1578b0f42ee768c1a2d78a7be4ce55acbe0331b5d6ca`](https://stellar.expert/explorer/testnet/tx/587121f9f11244e887af1578b0f42ee768c1a2d78a7be4ce55acbe0331b5d6ca) |
| **Dispute (T15/T17/T25):** Teller auto-flags with a bond | [`d11eba35e3a6b1aea294adfc01be578683796435915ab3f90105a0b21425a967`](https://stellar.expert/explorer/testnet/tx/d11eba35e3a6b1aea294adfc01be578683796435915ab3f90105a0b21425a967) |
| …payer matches the bond | [`a947f2f06b21953b5634d5025b7c77393be3754e624b1d7d288eec338d11532a`](https://stellar.expert/explorer/testnet/tx/a947f2f06b21953b5634d5025b7c77393be3754e624b1d7d288eec338d11532a) |
| …evidence hash submitted | [`b144da513b54ecfff890023ba6cbe26268c3d1efd1248bef8fe5adb550f252da`](https://stellar.expert/explorer/testnet/tx/b144da513b54ecfff890023ba6cbe26268c3d1efd1248bef8fe5adb550f252da) |
| …arbiter rules for the payer (session-ID check) | [`6943c41ef956faded068c82838236322c46e021423adc5a8dc5bea68e8b6e7c9`](https://stellar.expert/explorer/testnet/tx/6943c41ef956faded068c82838236322c46e021423adc5a8dc5bea68e8b6e7c9) |
| **Late credit (T29/T37):** Teller auto-flags | [`c55538820979cec0dd057a15e8ebece2779d7ccc937fcff15735e8a932521355`](https://stellar.expert/explorer/testnet/tx/c55538820979cec0dd057a15e8ebece2779d7ccc937fcff15735e8a932521355) |
| …a late genuine credit releases, refunds bonds and closes the dispute | [`3dc18c55695271998f57d3bf1dbf72c50890b62b8eb5224875811b926c884d5b`](https://stellar.expert/explorer/testnet/tx/3dc18c55695271998f57d3bf1dbf72c50890b62b8eb5224875811b926c884d5b) |
| **Match fund:** passkey donor pledges | [`d39ff7c2090555d5e1c4474cbeb6349d7438ad4008f5aa1c3c02f9ba88c19c51`](https://stellar.expert/explorer/testnet/tx/d39ff7c2090555d5e1c4474cbeb6349d7438ad4008f5aa1c3c02f9ba88c19c51) |
| …the school's proven credit alert unlocks matched USDC | [`d1cb5b070c0a289200590a2c49b2c960a6ed031417830dcec9282556b5e6872d`](https://stellar.expert/explorer/testnet/tx/d1cb5b070c0a289200590a2c49b2c960a6ed031417830dcec9282556b5e6872d) |

Earlier sections are history: they ran on the non-hiding verifier v1 (D-001) and escrow v1/v2.

## Gate 1: a TESTBANK alert proof verified on Stellar testnet

| Step | Tx |
|---|---|
| Circuit `tb_credit` activated in nfa_verifier (after the timelock) | `485fd351dd53682fc73fe8f90f658a6d3b752f726ea7002c81148ee04fe18913` |
| Real proof of a DKIM-signed TESTBANK credit alert verified on-chain (₦50,013.00, account ****3456, ref NFA-7F3K2Q) | `91fce226a713ac61bda6a5ab0ba913cbf909830f0c259c43ed370a2522332500` |

## TESTBANK key in the registry (timelocked)

| Step | Tx |
|---|---|
| `propose_key` TESTBANK (`alerts.testbank.nfa` / `testbank.nfa`, selector `nfa2026`) | [`03522fd1…`](https://stellar.expert/explorer/testnet/tx/03522fd148db8d3c7a3fdaffcf050488a4622f3ca7ed99211efb97e7b0a7cb5f) |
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

## Hosted demo desk (Railway) and browser e2e

The desk is a TestBank merchant whose Teller runs in the API on Railway (`apps/api`). It provisioned itself on testnet:

| Step | Tx |
|---|---|
| Desk `create_ad` (ad 2, Teller mode, ₦1,600/USDC) | `a48817756276bc118a38200d4ce0cc9267f2a3a9d3796e7c268be99fa39f1bc3` |
| Desk `deposit_liquidity` 250 USDC | `7e1d8a0a56dad16cc5d0eedb0b31dcf223fb3b96a78c8c0e67d52e0d3e2a40d4` |
| Teller `heartbeat` from Railway | `8e759f572ab5fd79397dea8b91c1622cc23f473844fe4729d3cda7668ba798de` |

Releases by the hosted Teller, each preceded in the e2e by a forged alert that was rejected at the DKIM check and never submitted:

| Deal | Release tx | Alert → release |
|---|---|---|
| 2 (local API run) | `87bdc652e680d29534cd05e394f9704d93ee6cb814232be278ed3e715f26ce81` | 7.1 s |
| 8 | `ac4f99f38d22c5864faa26a8b2184cecce26868390c94a3c961b172e25c90a06` | 8.5 s |
| 9 | `7c3e482b40b2a3a6f6d1353b794a8832864c3df0f3291ccd58aa1d7b05103341` | – |
| 10 | `68f5497c529d40108502de27fdce31206edda446d73fe9d8f30ca883fa1fe588` | – |

The Playwright suite (`apps/web/e2e`, run against https://no-fake-alert.vercel.app) also creates passkey smart accounts through our relayer, opens deals with them, and releases a merchant's deal with a proof generated in the browser. Every run produces fresh transactions; they show up on the escrow's page on stellar.expert.

## Sell direction (escrow v2, 2026-12-16; history)

A seller locks USDC; the desk pays naira through TestBank and proves its **debit** alert on-chain
(`claim_paid`). Run with `pnpm --filter @nofakealert/api e2e:sell` against a local API (local desk
keys) on the shared v2 contracts. The browser version, `apps/web/e2e/sell.spec.ts`, passed against
production too.

| Deal | Step | Tx |
|---|---|---|
| 4 | Desk's debit proof verified: `claim_paid`, deal PaidClaimed | `f1a9e5ab4315bfc2fa1927c74a918f750cf888f85d9effce3f94bd832c2ae98e` |
| 4 | The seller proves **their own** credit alert (with their salt): `release_with_proof` | `0950df3f10d51b55986e2979e2741bc83f5acdb959b5d548d505e54c2263252d` |
| 7 | Seller flags "not received", bond from their wallet | `0c173485db6e2c8979dc89d17122046f998df3cf6e6730e5a322da85da35dc85` |
| 5 | No answer within the Classic window (15 min on testnet): the desk calls `finalize_default` | `5862b02e3542f92cf60919daa8916aebf2c13f8653651216f7207c3db81a4e43` |

## Disputes on escrow v2 (production Playwright run, 2026-12-16; history)

| Deal | Step | Tx |
|---|---|---|
| 2 | After a debit proof, Teller's auto-flag, the bond match and the session-ID reveal: the arbiter rules | `3351af4633d1dfc58684b066ef93708690018f29cb4e08eb6de47c413ce1acf7` |
| 3 | A late genuine credit closes the dispute (`LateCredit`, no arbiter fee) | `0dc235b21cb0046ab41e1826de577933290b2efc3933a7a408d1f9096a1841f2` |

On v1, deal 25 was ruled by the demo arbiter in `c0d95664f74a83336d324018d15d0298c58fece18926560c9e53c46a7964c5a4`.

## Second app: Naira Match Fund

| Step | Tx |
|---|---|
| ₦25,000 donation proven from the school's credit alert; 15.625 USDC matched to the school | `ee77acc0dbf15bacd32e2aa5d5d406e185604e40d5d18f1c681a8066a24abe37` |

## SDK only

`pnpm --filter @nofakealert/sdk example:buy` uses only `openDeal` and `watchDeal`. Deal 12 was released by the hosted
Teller 13.5 s after the TestBank transfer: `5ed811c3504c6ef671abbb4e4fe095945b125c0cd7fc1b25e5ba0e6eaf5cff45`.

## Real bank proof

Not yet. It waits on Gate 0 (the owner checks real GTBank/Opay alert headers). When it exists, only the transaction hash and public outputs go here.
