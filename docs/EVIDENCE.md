# Evidence

Every claim here can be checked on [stellar.expert (testnet)](https://stellar.expert/explorer/testnet). Only transaction hashes and public proof outputs appear here. No real bank email, account number or name is ever committed.

## Real bank transfers at a glance

Five real naira transfers, seven proof transactions. The project's builder made all five, to their own GTBank account, so they show the system works with real bank emails; they don't show use by customers.

| Run | Date | Sent | Alert proven | Contract call | Result on-chain | Fee (XLM) | Transaction |
|---|---|---|---|---|---|---|---|
| A | 2026-12-22 | ₦119 | GTBank credit | `submit_proof` | platform order marked paid | 424.6891634 | [`f48f8dce…4b83`](https://stellar.expert/explorer/testnet/tx/f48f8dceb49974b2ac54f1904038528e7096034f9030f343bdd76f5c430b4b83) |
| B | 2026-12-22 | ₦639 | GTBank credit | `release_with_proof` | escrow released 0.1 USDC to the buyer | 0.4410682 | [`96226d8b…e26b`](https://stellar.expert/explorer/testnet/tx/96226d8b4b3de23dad9ac21b17efdd0af89169548f4a4e1f570ae245a511e26b) |
| C | 2026-12-26 | ₦208 | Opay debit | `claim_paid` | deal marked `PaidClaimed` (no USDC moves yet) | 0.0418116 | [`1ee14a27…f01e`](https://stellar.expert/explorer/testnet/tx/1ee14a272cf858030bcb2f011998db8564b1a8da18889bf464f18092808bf01e) |
| C | 2026-12-26 | ₦208 | GTBank credit | `release_with_proof` | escrow released 0.1 USDC to the buyer | 0.0996649 | [`1e528c54…4236`](https://stellar.expert/explorer/testnet/tx/1e528c54bfc900bb09c73d504303dda590ddf1fae1fc6f7c309c7c6b5d7d4236) |
| D | 2026-12-26 | ₦1,025 | Opay debit | `claim_paid` | deal marked `PaidClaimed` (no USDC moves yet) | 0.0418203 | [`7b5997f9…656f`](https://stellar.expert/explorer/testnet/tx/7b5997f9ecabca0347a61fbb2aaf62fdd74781bebcefa60138eafb08d6ff656f) |
| D | 2026-12-26 | ₦1,025 | GTBank credit | `release_with_proof` | escrow released 0.625 USDC to the buyer | 0.0996758 | [`a774c876…21f1`](https://stellar.expert/explorer/testnet/tx/a774c876ffb5b6329754ba7b1db44e49f50df9680219ac20d44cad27a3ce21f1) |
| E | 2026-12-28 | ₦938 | GTBank credit | `submit_proof` | platform order marked paid | 0.1534059 | [`bb4d38d4…087a`](https://stellar.expert/explorer/testnet/tx/bb4d38d43577cecc25f9e60a91becd0053d7aad74a2973ce66e1c4f5812e087a) |

`pnpm --filter @nofakealert/scripts verify-claims` decodes each of the seven and checks the contract, function, circuit, alert type, exact naira amount, USDC moved and fee against [`deployments/real-bank-evidence.json`](../deployments/real-bank-evidence.json). What the chain can't show is that the naira itself moved: that rests on the bank's signature. Why run A's fee is so high: [BENCHMARKS](BENCHMARKS.md#why-one-proof-cost-425-xlm).

## Contracts (Stellar testnet)

Current ids are in [`deployments/testnet.json`](../deployments/testnet.json).

| Contract | Id |
|---|---|
| nfa_verifier | `CADD6P54E7J6EUXZKF3MCWZZB5ZH7ZXPS6W252SHMOEZFM6U5RBFEHLD` (release v0.4.2, since 2026-12-17 13:09; zero-knowledge UltraHonk) |
| nfa_registry | `CCAGVCWZSVJK7HBS7GTKBGEYH22ZTA7TPUHIDMR76KPRQGW4AVCSQZVF` (release v0.4.2) |
| nfa_escrow | `CCBNUX6SELQH5PA2XJXGU7XGV64JBS5KQCZIHSBXTRS4GV77NX6OGEJV` (release v0.7.0: late-alert grace, terms fixed per deal, D-046) |
| nfa_arbitration | `CARIBLTWT7QEC3D2K5KIXTOWXI56OYSEOW6KOV7J74ZBKNTEGSPI44YX` (release v0.7.0, bound to the new escrow) |
| nfa_match_fund | `CB7TTIXHNS56377P7WL77HCMHHEWMMJ2TTQYCEOOWEC7X7N6P5PEIAHK` (release v0.4.2) |
| nfa_attest | `CDUENQ5PV2FXEGQ5TE4SKNSJWAKNFUMSME2D62MLFACNDAZEIK5TEMMZ` (release v0.5.0, CI-built and attested; deployed 2026-12-17 by `scripts/deploy-attest.sh v0.5.0`, D-031) |
| nfa_attest v2 (retired 2026-12-17 for the v0.5.0 build) | `CBEYDDBG6G73MULA4F5RWWDYX4W5HMO7TINMPDYI3NFG5CAWGYJ3RST3`: same source, built locally. Removed as a verifier consumer in `c27a6e2f95dfee62f184bcecbe9ff782366c3509527b18701487d21c70e49a35` |
| nfa_attest v1 (retired 2026-12-17, the same day) | `CA3XLN7KEHNJOGSUS2IGUSWKBSPVWFXR4YX3DIQQ6NIVSUUOE6DA6I5A`: it had no `order_for_amount` view, so Teller couldn't find orders. Removed as a verifier consumer in `0677b416f5b4f833dbf402937eb551219b5f1b68f5a55ba2befbfb44abd6e25d` |
| Admin of verifier, registry, escrow and arbitration | `GAVA6PZ2SVXDECRSVCGZ6FUHYTABB3X6HMLUCUIW2DIGSVCDAPFIK6MQ`: a 2-of-3 multisig account (master key weight 0) |
| EURC (Circle testnet, SAC) | `CCUUDM434BMZMYWYDITHFXHDMIVTGGD6T2I5UKNX5BSLXLW7HVR4MCGZ` (issuer `GB3Q6QDZ…NM2ZTVO`, home domain circle.com) |
| nfa_escrow v0.6.0 (retired 2026-12-26 13:29) | `CDPKONTYQTU46NOSPXVDJWS6ASNX5JZFI7VIQI4BTLBFFZSWAQQF4YVP`: deals from 2026-12-24 to 2026-12-26 ran here, including the real Opay claim and GTBank release (deal 15). v0.4.2 `CCNJTA6N…W3Q6` came before it |
| nfa_arbitration v0.6.0 (retired) | `CAYT3ZCXBIWTZUDGLHQSL6PG2WI2G6NGDBQ2LNN537GKH776BNUPFFDR` (v0.4.2 `CAZJPYNK…VAS2` came before it) |
| nfa_verifier v2 (retired 2026-12-17 13:09) | `CCFQVQL6U3DLBD5U6TVIJQ3T4GOUVQB4UM57BGSETTSMLWIM4C3HYU2E`: the "Zero-knowledge release (v3)" section below ran here |
| nfa_registry (retired) | `CDLIJBI3NTT3WIT54ZUHAWQSZ5OIN2RDHPR4MWGBD4WKDF3J4TS3H6Y6` |
| nfa_escrow v3 (retired) | `CBRCERVBEHC4V4CFGBJYVFMH2Q6TZBVWWKOR24T4AEMFADGEREH5OQPW` |
| nfa_arbitration v3 (retired) | `CC47L66BQTYDMFKE66PLWHRPYMRRQ3DAQLYAB3UG6R6LPP37MWBTPPIG` |
| nfa_match_fund v2 (retired) | `CB5OAAB6BSWUC67FHK4W6LP7V6HPMNRZAMUJWNVQRJDWJIDQT55SGBJA` |
| nfa_verifier v1 (retired) | `CDQKPXRZM5H6NMRNN5WBJM3S5RBREXCNK2ZDHGCPXH3LYRWB5IFCWHH3`: non-hiding UltraHonk (D-001); every proof transaction below dated before 2026-12-17 08:40 was verified here |
| nfa_escrow v2 (retired) | `CCXL6WXFEYJA7MQVHLN7CUKN2VGVDQLRUKHNPX3KTGN5VIMUTRCBB4DD`: deals from 2026-12-16 13:20 to 2026-12-17 08:40 (D-024) |
| nfa_escrow v1 (retired) | `CAKEY2ZZKY4QSKKMJJF6SWMWZJDXAL4MVPKO4WI35RZ3ZFQRZRGFKWBH`: the deals and transactions below dated before 13:20 on 2026-12-16 ran here |
| nfa_arbitration v2 (retired) | `CDGXE6U4BFKFLLN5STE3M3MIIKLIPPAGJ5T6OU7M2VUJFIOYMX2W7KLU` |
| nfa_arbitration v1 (retired) | `CCUVSGXDMQADJP7XUPXOBH6A7BOXBJPD6VBBRWQ5UV6X5YMZWYMTRSZF` |
| nfa_match_fund v1 (retired) | `CANE6EGYGAN6Q5E2SREZNRJX73JSB4HXJ5AKP3LFJAZYGHPCJJNEH2SO` |
| USDC (Circle testnet, SAC) | `CBIELTK6YBZJU5UP2WWQEUCYKLPU6AUNZ2BQ4WWFEIE3USCIHMXQDAMA` |

Superseded: escrow `CCT2KGSONA7UW7EEAK53B3P32TVKJGPC7WMB57ICEUSECJ235R34OAYX` and its arbitration `CDYG4K2GX6TUV2KJSTUMTBICAN23AFRONR6EHRBZ6KNSJMGLITXUERWH` had the PRNG footprint bug (D-014). Its test funds were withdrawn ([`34991b7a…`](https://stellar.expert/explorer/testnet/tx/34991b7af90f768868909963e6eea0815d981d38c4f469937545eab4f1fd066f), [`9ddfd5b3…`](https://stellar.expert/explorer/testnet/tx/9ddfd5b38cf9d287c9e6eac8bd4cbfaf1904be68b4f1e04a3ba7f978c5e26d06)) and the verifier stopped accepting it as a consumer ([`108019be…`](https://stellar.expert/explorer/testnet/tx/108019beabf66b273db492c35593004648a5acd5600690880de5387e51ecc62c)).

## Release v4 (v0.4.2, 2026-12-17; D-029)

Deployed by `scripts/deploy-release.sh v0.4.2` from the wasm files the GitHub release workflow built (the SHA256SUMS were checked before deploying). Every transaction can be opened on stellar.expert; the events listed are what the API indexer stored for them.

The activated verification keys and bank key, as read back with `circuit --circuit_id` and the `key_added` event: `tb_credit` vk SHA-256 `fff96c9c5ba26b25dbb6e82545b4dcf25b0deb16817451b73b04bdd44bdaf881`, `tb_debit` vk SHA-256 `6de6aa3a8cb8d93afdb7af6b3e14d041f3bb2cb06ebdbfe754b5b33c6be19e64`, TestBank key_hash `06e8886c94684f8a46412ec203329e57aaa079b3e17b41ac35981ea66175770d`.

| Step | Tx |
|---|---|
| **Release v0.4.2 (D-029).** Built in GitHub Actions; `scripts/verify-wasm.sh v0.4.2` rebuilds the tag locally and gets the same SHA-256 for all five on-chain contracts (verifier `5d26fced…`, registry `a3d1baee…`, escrow `179030d4…`, arbitration `059eaac6…`, match fund `38828675…`) | — |
| **GitHub build provenance:** `release-contracts.yml` re-run for v0.4.2 after the repo went public; the rebuild equalled the published SHA256SUMS and was attested. `gh attestation verify` passes for the wasm fetched from all five contracts ([run 50071756674](https://github.com/Gbangbolaoluwagbemiga/no-fake-alert/actions/runs/50071756674)) | — |
| Verifier deployed (after its wasm upload) | [`5786ad2d…`](https://stellar.expert/explorer/testnet/tx/5786ad2d22eb1840705d1b7c7e6dee5a6b1a465c682858debd475b9fc36bf7d2) |
| Circuit `tb_credit` proposed (timelocked) | [`6ec52125…`](https://stellar.expert/explorer/testnet/tx/6ec52125ab02a981f4a560909d6049bf2eab44a8e5c6cbe439853d55e16ecd1b) |
| Circuit `tb_debit` proposed (timelocked) | [`3a17d0c4…`](https://stellar.expert/explorer/testnet/tx/3a17d0c414e07a503b7349ef34a0c6bbf428137f96149eacd490a9c251a7c56d) |
| Registry, escrow and arbitration deployed (three `CreateContractV2` transactions) | [`113885e2…`](https://stellar.expert/explorer/testnet/tx/113885e2cad84e27903dce0d238b370ff1e8d72165aaaa9fb9df28b81c957c4f) [`8fd41003…`](https://stellar.expert/explorer/testnet/tx/8fd41003524ad97fe4dcefac6acced681b6a540e736880caec4de31f5ad8bcd1) [`7fae68a2…`](https://stellar.expert/explorer/testnet/tx/7fae68a23b237373ce8bc3461e1d70054040389834993a2da8e53ffd4d837b49) |
| Escrow config set (staking tiers Starter 0→25, Verified 20→100, Pro 100→1,000; assets USDC and EURC) | [`b1324d3c…`](https://stellar.expert/explorer/testnet/tx/b1324d3cd74e15e8fdcebc3748bfcccc188037c89580d7008afcf0fd3cfc925d) |
| Verifier consumer list: escrow allowed (`consumer_set allowed=true`), then the previous escrow disallowed (`allowed=false`) | [`767a30f3…`](https://stellar.expert/explorer/testnet/tx/767a30f3a18b7c71c17fefcc5c83951f8bef32d831032a3d50552635eaf21700) [`79253f17…`](https://stellar.expert/explorer/testnet/tx/79253f1794fa6f9a6b046c391cae986a9f5e18f5ac6947fb0b47c48f61ad2483) |
| Demo arbiter registered | [`41a413d4…`](https://stellar.expert/explorer/testnet/tx/41a413d4143431a99dc2c7bd9a07449a2a710737d4abc1db63c055a9511f71ea) |
| TestBank key proposed (timelocked) | [`56afcff6…`](https://stellar.expert/explorer/testnet/tx/56afcff63490141a6565dd56c52d7cacf17a3736535ef8b7ea95ab321e852786) |
| Match fund deployed, then allowed to consume alerts | [`f0ead3f6…`](https://stellar.expert/explorer/testnet/tx/f0ead3f6da5530b460f182466bdeb1d251e779e412b64498fe717cbdb85c5158) [`c5dd71aa…`](https://stellar.expert/explorer/testnet/tx/c5dd71aaa5895a0eeda0d7030a28e79cbf069157771fb7cb6528ddbff2f76c16) |
| `tb_credit` activated after the timelock as `UltraHonkKeccakZk` | [`b0555c8c…`](https://stellar.expert/explorer/testnet/tx/b0555c8cde67b2225bac2086164a995ee8206fe839b396793ee491a2898b8f40) |
| `tb_debit` activated as `UltraHonkKeccakZk` | [`71a373b0…`](https://stellar.expert/explorer/testnet/tx/71a373b0e7f1cfe0fcc43850b447ae47efaf1cc621498a7db1307b9ccdfe6c7d) |
| TestBank key activated | [`0cada09a…`](https://stellar.expert/explorer/testnet/tx/0cada09ad2dbca6557863698d7bf0d0bd683ebdf94a6171d44b9df71d7cf535e) |
| **Staking tiers on-chain** (`pnpm --filter @nofakealert/scripts e2e:testnet`): ad at Starter (5 reserve); a 31.25 USDC `take_ad` is refused with `AboveTierLimit` (#38) in simulation; the merchant stakes 15 more | [`ca7dea32…`](https://stellar.expert/explorer/testnet/tx/ca7dea32a9db908b363d7f58bb7fb85624e75f505d8b4dd6f5b99dee87e03e09) |
| …now Verified (cap 100): the deal opens | [`34da59d8…`](https://stellar.expert/explorer/testnet/tx/34da59d8a99f7a7f951b81898adf93066699a1ff7ca967d25e7fef24ddf052c4) |
| …and a zero-knowledge credit proof releases 31.25 USDC, 14 s after the alert was signed | [`7f3ab289…`](https://stellar.expert/explorer/testnet/tx/7f3ab2896d7cdcc6e67eefb91f98a7654ebcbe7e6cc3802d69d147613ce5c790) |
| **2-of-3 governance (T13).** Governance account created: master weight 0, three signers of weight 1, thresholds 2/2/2 | [`d80531c4…`](https://stellar.expert/explorer/testnet/tx/d80531c4e75b90f8a492e02e2a65e39fa613a7065fb785267a1459e53ebf9ed4) |
| Registry admin → governance (old and new admin both sign) | [`20981bb5…`](https://stellar.expert/explorer/testnet/tx/20981bb59cc22821361e3e2bf8a7f0362f02fe407d4965b5c80b220e4ae32c68) |
| Verifier admin → governance | [`2ac0489b…`](https://stellar.expert/explorer/testnet/tx/2ac0489b79a2bae2400398345c6c51d43a75cf33f60751fbd55c585d23fb53da) |
| Arbitration admin → governance | [`14338e8e…`](https://stellar.expert/explorer/testnet/tx/14338e8e4d2bee1922fba3ac7d2e48576d8bd30192d8dd165f11ec3082f3fe31) |
| Escrow admin → governance (`set_config`) | [`b9df00b6…`](https://stellar.expert/explorer/testnet/tx/b9df00b6cab2e51e68fb46e477014f82833831edfe7506c873e1a5a59e04a858) |
| An admin call signed by one governance signer is refused (`Error(Auth, InvalidAction)`, simulation); the same call with signers 1 and 3 is accepted | [`a1a02eb3…`](https://stellar.expert/explorer/testnet/tx/a1a02eb3bec653a1f5a01402b594c2f9594fccb7d189f62c995c3182cf0e0d58) |
| **Production Playwright run, 2026-12-17 13:24–13:38** (20 of 20 tests passed against https://no-fake-alert.vercel.app; agent discovery passed on a rerun after skill.md was redeployed with the v4 ids). Buy flow: deal 1 opened | [`2d72680b…`](https://stellar.expert/explorer/testnet/tx/2d72680b6528bb66bd92806fc6fcaa3979fb49c6427d56a81dc0fc73548d6bea) |
| …released by a zero-knowledge credit proof | [`63727d71…`](https://stellar.expert/explorer/testnet/tx/63727d71f8f17c738bbac2f87dafa77c1eaa53d7bfd05e54cbb050e30d610a3b) |
| **Passkey buyer:** deal 4 (smart-wallet payer, fees sponsored) released by the desk's credit proof | [`551fde3f…`](https://stellar.expert/explorer/testnet/tx/551fde3fc09c00de8585b74458a9bf394e91ed9ffba79a008996516768f425e1) |
| **Merchant onboarding:** deal 3 on a new passkey merchant's ad, released by a proof made in that merchant's browser | [`8d78a1c5…`](https://stellar.expert/explorer/testnet/tx/8d78a1c5ae1d11f0c334e071df6748ae49b351c693168f49a76f55759f079117) |
| **Sell flow:** deal 5, the passkey seller's USDC locked; the desk proves its debit → `PaidClaimed` | [`1432158d…`](https://stellar.expert/explorer/testnet/tx/1432158db24b468d9be770a92fbfa89fea2c4e06f01c6c579c17e85d206f0629) |
| …the seller's own credit alert releases | [`9c31b0e3…`](https://stellar.expert/explorer/testnet/tx/9c31b0e366c6fca7b10fd7fd84ab6b4f0e0c3a955e093534959a4dea31ed6b64) |
| **Dispute (T15/T17/T25):** deal 2 debit proof → `PaidClaimed` | [`b51527be…`](https://stellar.expert/explorer/testnet/tx/b51527be5c3d865fd3813be49513af417e2ed09abb7877bab15e143b2123ef3d) |
| …Teller auto-flags with a bond from the reserve | [`06ce1777…`](https://stellar.expert/explorer/testnet/tx/06ce17774a6eec111091f6ec309cfefbefce58881c61e251ae5b6019a90c9a6b) |
| …payer matches the bond, arbiter assigned | [`83052ac5…`](https://stellar.expert/explorer/testnet/tx/83052ac5d4566956fc67ed5e9d3f74f5b657fff1b0ff3d7c892988d153884ebe) |
| …evidence hash submitted | [`5110416f…`](https://stellar.expert/explorer/testnet/tx/5110416f2b3b26055c13de3b71aa9bf994f07ed521118da2481a9ad32a496e77) |
| …arbiter rules (session-ID check) | [`7b0f94ed…`](https://stellar.expert/explorer/testnet/tx/7b0f94edc6bdfedbb3ff0e46776683c41d5dbcab3c94e05569a15ea4ed8a3fba) |
| **Late credit (T29/T37):** deal 6 auto-flagged | [`8f7dd03f…`](https://stellar.expert/explorer/testnet/tx/8f7dd03f9a7f49f7e03f04023aa00a5d418dac4a62068b88084217c8685244be) |
| …a late genuine credit releases, refunds bonds and closes the dispute (`late_credit`, `dispute_closed`) | [`ef90f893…`](https://stellar.expert/explorer/testnet/tx/ef90f893ac9dabee24ff5ad7121342fc504bebf01d941608d5c85dce3ff0644d) |
| **Match fund:** passkey donor pledges | [`8723e360…`](https://stellar.expert/explorer/testnet/tx/8723e360392079fa75f238e2fd168c63880831de1970d848abab26c903698806) |
| …the school's proven credit alert unlocks matched USDC | [`b2b8e0b4…`](https://stellar.expert/explorer/testnet/tx/b2b8e0b4a14074121d04ff08ac2abf20ad81d81a5a2fc7561e837c8f6b5549a4) |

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

## Proof of payment for any platform: nfa-attest (2026-12-17; D-030)

`pnpm --filter @nofakealert/scripts e2e:attest` uses two test platform keys (`nfa-e2e-platform-a`, `nfa-e2e-platform-b`). Neither stands for a real company. This run is on the current contract (release v0.5.0).

| Step | Result | Tx |
|---|---|---|
| Deploy from the attested v0.5.0 wasm (`709a3962…1e13`; `gh attestation verify` and the `source_ref` meta checked first) | Deployed | `742ae98ce1036ba05d12c23cb5728500a50a81d77c73c4bc2b331e6cffbfd690` |
| The multisig allowlists it as a nullifier consumer, then revokes the v2 contract | `is_consumer` → true / false | `b6071d8c8bd36dbbb6247911e7d51663b3caf7e3d37490b87afe5d6ec51f6d3a`, `c27a6e2f95dfee62f184bcecbe9ff782366c3509527b18701487d21c70e49a35` |
| Platform A: `open_order` for ₦50,000; the contract picks ₦50,326 and reference NFA-DEYW9Z | Open | `85fdb05d9e425e2ecd5c8dd82920661e6aa97d3d85ff0e8fa1da604594b9fd04` |
| Platform B: the same merchant and ₦50,326 while A's order is open | refused, `AmountInUse` (#7), simulated | none |
| A relayer key submits the zero-knowledge proof of the merchant's TestBank alert (proved locally in 1.8 s) | A's order Verified, 11 s from alert | `198eb5692ee81f97114be77b7190d976fb924cf0af1e8131c96badb19c6f0142` |
| Platform B: `open_order` for ₦50,326 once A is verified | Open | `c2bab8b65673f543d280419c73fa1998c906a4857968c558a0c9a0c5aea569c2` |
| The same alert submitted for B's order | refused, `AlreadyUsed` (#110), simulated | none |
| Platform B: `cancel_order` | Cancelled | `0691db1ef2d6eb917920be3c2d6c9a8c21acd4317e4afb37930faef82116220b` |

The run on the v2 contract (same source, built locally) is history: allowlisted in `6d1c828434537dfd89a10f08a8e3127ffb990ebeae4141623a957c1c5266d29c`, then:

| Step | Result | Tx |
|---|---|---|
| Platform A: `open_order` for ₦50,000; the contract picks ₦50,154 and reference NFA-A46T77 | Open | `9090648b35ef7e7de3473d56a0da906cac260618b004510d12a1fc07e44d76ff` |
| Platform B: the same merchant and ₦50,154 while A's order is open | refused, `AmountInUse` (#7), simulated | none |
| A relayer key submits the zero-knowledge proof of the merchant's TestBank alert (proved locally in 2.8 s) | A's order Verified, 14 s from alert | `ea266f81068799230b21563b5d12012d1de55e8948e4b7ab854247e9bcdb065b` |
| Platform B: `open_order` for ₦50,154 once A is verified | Open | `b30dd66cc57a8453a99a43f53d41d5beffe29914113c4545d1745308a2d886d4` |
| The same alert submitted for B's order | refused, `AlreadyUsed` (#110), simulated | none |
| Platform B: `cancel_order` | Cancelled | `04379bc5ee469c72cec0e8b53915764c2a7645f4f6f3920c358954e7a9cf8c25` |

The first run, on the retired v1 contract, is history: open `d0d4b3cf5422e61e1ee3160d9da254545159dff68e64508d045cc0d10e7ceb40`, verified `ab16631775a9e3a6593619fdbda7d35ea85d2a72e1da6d4cb4125d90eca3e47b`.

**Teller in any-platform mode, through the hosted API flow (local run against testnet):** a fictional platform's order was proven by the desk's Teller with no deal involved (`submit_proof` `0520eddfecee7013a12f163eb414534b1c2920bb2c255f47d3365a7d0d2dfcfd`), both signed webhooks (`order_opened`, `payment_verified`) were delivered with status 200 and verified by the receiver, and the reuse on the other platform was refused ("This alert was already used."; its order cancelled in `2ab3e40a33cff9a1660b21690308443a7ab2f4d8997bd81bb2e16b5726cab3c7`). Browser test: `apps/web/e2e/platforms.spec.ts`.

**A merchant's own cloud Teller proving another platform's order (production, 2026-12-23):** Demo Platform B (fictional) opened an `nfa-attest` order for the NFA Cloud Desk; the buyer paid from a TestBank account; the cloud desk's Teller, a separate Railway service holding only its scoped key, proved the alert and submitted it itself (`submit_proof` [`63d75c3c3cd02eca6162954e94cc981fca188ffd35f4798f3bba4a9685c2d998`](https://stellar.expert/explorer/testnet/tx/63d75c3c3cd02eca6162954e94cc981fca188ffd35f4798f3bba4a9685c2d998), source `GCZEVJQP…VS55`, the Teller key). The platform then received its signed `payment_verified` webhook. Browser test: the second test in `apps/web/e2e/platforms.spec.ts`.

## Second app: Naira Match Fund

| Step | Tx |
|---|---|
| ₦25,000 donation proven from the school's credit alert; 15.625 USDC matched to the school | `ee77acc0dbf15bacd32e2aa5d5d406e185604e40d5d18f1c681a8066a24abe37` |

## SDK only

`pnpm --filter @nofakealert/sdk example:buy` uses only `openDeal` and `watchDeal`. Deal 12 was released by the hosted
Teller 13.5 s after the TestBank transfer: `5ed811c3504c6ef671abbb4e4fe095945b125c0cd7fc1b25e5ba0e6eaf5cff45`.

## GTBank on testnet (2026-12-22; D-033)

GTBank passed Gate 0 (docs/BANKS.md) and its credit circuit `gtbank_credit` is registered through the 2-of-3 governance account and the timelock:

| Step | Tx |
|---|---|
| Registry: GTBank key proposed (`gtbank.com`, `s=mail4`, RSA-1024, ToAddress, credit) | [`f89f9c85…0d3e`](https://stellar.expert/explorer/testnet/tx/f89f9c85419298ceeb273c29a01162c799279bd6fde1e9d2b850206b47200d3e) |
| Registry: key executed after the timelock | [`bb474510…c622`](https://stellar.expert/explorer/testnet/tx/bb47451029239c4c939f4720be8241361b63ff517517962e4eec3d02efacc622) |
| Verifier: circuit `gtb_credit` proposed (VK sha256 `d5d222885b639018…`) | [`bb0319ac…8eae`](https://stellar.expert/explorer/testnet/tx/bb0319ac089132bd5d42e8c15cf4f9cfd7d3803e6d8fe4d8c431c8c584d28eae) |
| Verifier: circuit executed after the timelock, as a fee-bump transaction (the rent for the verification key is above the uint32 fee field; D-033) | [`09d2cef9…159d`](https://stellar.expert/explorer/testnet/tx/09d2cef95320dcd03328982e91e67d8cc923e67be753b1844736ef9ebcd2159d) |
| The same fee-bump path, forced on a cheap read-only call to test it (`NFA_FEE_BUMP=always`) | [`d123e3e7…0c8b`](https://stellar.expert/explorer/testnet/tx/d123e3e79bb59ff95b9c929f9315e36aaf16a69f353d95af5bbda5911e4b0c8b) |

Check it yourself: `verifier.circuit("gtb_credit")` returns bank `GTBANK`, proof system 1 (ZK), and `registry.keys("GTBANK")` returns the active `mail4` key.

## Opay debit alerts and release v0.6.0 (2026-12-24; D-042)

Opay passed Gate 0 for **debit** alerts (docs/BANKS.md): `d=opay-nigeria.com`, `s=nc2048`, RSA-2048, no `l=`. The `opay_debit` body circuit proves the recipient's 10-digit account (last 4) and name, the amount, the transaction number (as `session_id_hash`) and the time. Escrow v0.6.0 accepts a debit proof from the payer's own bank when it matches **both** the recipient's last 4 digits and name hash (the naira usually leaves a different bank than the one it lands in).

| Step | Tx |
|---|---|
| Registry: Opay key proposed (`opay-nigeria.com`, `s=nc2048`, RSA-2048, BodyAccount, debit) | [`4f3ac582…5d31`](https://stellar.expert/explorer/testnet/tx/4f3ac582de9f55d0bee13bb36fb18f2f5392a4bcc7ba96bdbb2080d627315d31) |
| Registry: key executed after the timelock | [`a1425534…42ea`](https://stellar.expert/explorer/testnet/tx/a1425534228e2c690857ce01e9ec115ecc459feb3767ed64a9e33ab5a0ab42ea) |
| Verifier: circuit `opay_db` proposed (VK sha256 `24b093f4f4c4c222…`) | [`25f1f86e…0b01`](https://stellar.expert/explorer/testnet/tx/25f1f86e1a4c60f7972d74e1eb5ca637fbaaafaef533c770b37ec66575350b01) |
| Verifier: circuit executed after the timelock | [`34f4408b…ee8f`](https://stellar.expert/explorer/testnet/tx/34f4408b61f0be5793ea169a90d325558a5802916d4a74deb7dace59fa13ee8f) |
| Escrow and arbitration v0.6.0 deployed from the attested release wasm (`scripts/deploy-escrow.sh`); arbitration admin → 2-of-3 governance | [`a0baf197…f480`](https://stellar.expert/explorer/testnet/tx/a0baf1971f5129fa2cb857d2d40f8e0488e984d318f695bdd48ed0159da6f480) |
| Escrow admin → 2-of-3 governance | [`e8cd29b3…cf34`](https://stellar.expert/explorer/testnet/tx/e8cd29b3f551c500c35a0c40a3c030dbf53f731ffa81aff823e2e9d12b1dcf34) |
| Verifier consumer allowlist: new escrow added, old escrow revoked | [`26f1c025…baa7`](https://stellar.expert/explorer/testnet/tx/26f1c0252a59e64851adcc5b26c84fd07bf03a8f6d296e80ef9e3bcd0cb3baa7), [`43fe3620…b41f`](https://stellar.expert/explorer/testnet/tx/43fe362093cc01eae066612af30eb9646bbb52c641a8faa08789438418deb41f) |
| Cloud desk migrated: liquidity and reserve withdrawn from its ad on the old escrow | [`4b88391d…67d3`](https://stellar.expert/explorer/testnet/tx/4b88391d155efcd91ce3ad87a7c753e3171bbef6f9ff30c39bfd703e14b667d3), [`f3093d56…bd72`](https://stellar.expert/explorer/testnet/tx/f3093d56dd7162988e1fea6c306f7203e101e03af3fde63c7f493cd87834bd72) |
| Cloud desk ad 0 on the new escrow: created, liquidity, bond reserve | [`69900694…a264`](https://stellar.expert/explorer/testnet/tx/69900694be88162098b2be37eac6ce3a5831a2fcf2149c86808ff7952235a264), [`985f56c3…7e79`](https://stellar.expert/explorer/testnet/tx/985f56c3c126c649aa366f44a0cee1b5a3f0433130190a99d5512c3d30b47e79), [`bbd7941c…2b67`](https://stellar.expert/explorer/testnet/tx/bbd7941c41c3d8cda433b557158bde8e4bb7d06cd534a41b1e6667dd7a502b67) |

A real Opay debit alert (it stays in `~/nfa-private/`) proves natively in 7–9.4 s, and a simulated `nfa_verifier.verify("opay_db", …)` with that proof returns bank `OPAY`, kind debit, recipient bound. On-chain cost per verification: 84.4M CPU (docs/BENCHMARKS.md). The live claim ran on 2026-12-26 (Run C, below).

## Release v0.7.0: late alerts, fixed terms (2026-12-26; D-046)

| Step | Tx |
|---|---|
| Two expired, unpaid v0.6.0 deals (10 and 12) refunded to their ads before the move | [`f11cc593…db53`](https://stellar.expert/explorer/testnet/tx/f11cc593f1e2e10c4ee76d46650dca80a448d194d1d0d3c75e7a48bcfa61db53), [`0891b10a…5d13`](https://stellar.expert/explorer/testnet/tx/0891b10a35bbf63a586c245ed97dae363ee8ca02c035da0f500ec1e129015d13) |
| Escrow v0.7.0 deployed from the attested release wasm (sha256 `0259d0bf…a1f9`) | [`75fc7415…83d8`](https://stellar.expert/explorer/testnet/tx/75fc7415a4276f17ca6b951f3ca939a36ac96f9a9a8108934e8a273d55d383d8) |
| Arbitration v0.7.0 deployed, bound to the new escrow (sha256 `1c298727…26d7`) | [`7649158e…5f83`](https://stellar.expert/explorer/testnet/tx/7649158eac918d23495220403b2b8d3cf7f7308549ed22835dc44d34f5e55f83) |
| Cloud desk moved: funds withdrawn from the old ad, ad 0 created on the new escrow | [`f64113bf…e23f`](https://stellar.expert/explorer/testnet/tx/f64113bf1b986c7e958396dec3fa0943372c4c5030e5599fa700bae3a872e23f), [`34efe8db…b9c1`](https://stellar.expert/explorer/testnet/tx/34efe8db4014d7a770b8f3fe96341df5560f91981056843ca6020d1cf2b3b9c1), [`f82f89fc…e4d3`](https://stellar.expert/explorer/testnet/tx/f82f89fc251cbbdc45627dbce1a415045f608dbfd7a5f60cd6ab2834324ae4d3) |
| GTBank merchant moved: old ad 3 emptied, ad 1 created on the new escrow | [`9ead82b2…2296`](https://stellar.expert/explorer/testnet/tx/9ead82b2b86a83248047b7ff19ab030b0f7ddf1367d6dda6ec95016d7f442296), [`bc65d2e9…b727`](https://stellar.expert/explorer/testnet/tx/bc65d2e945172ddf085412124cf78f86102ed7094fe592b62078226ddc6fb727), [`29232aea…ed92`](https://stellar.expert/explorer/testnet/tx/29232aea9b42eb9eff1ae4f36ed995c248d2aa25d1b9c1fa9a3f3e408834ed92) |
| Demo desk moved: 252 USDC and 19 EURC withdrawn from the old escrow, automatically when the API restarted | [`fa8cb643…86c4`](https://stellar.expert/explorer/testnet/tx/fa8cb643d846d8ef78195997de51c5b9943cba855f8af158e00e5e8593eb86c4), [`343fdd81…a5d9`](https://stellar.expert/explorer/testnet/tx/343fdd815a730ccb1d80b764ed5c1797c808574725107ac974251505d9a7a5d9), [`f0705b49…5780`](https://stellar.expert/explorer/testnet/tx/f0705b49dfc02606e23950ea8fc8983054fbe600bfe9c33f4ee73d241c105780), [`7026bde0…d179`](https://stellar.expert/explorer/testnet/tx/7026bde006516007554e34a5adfcb712212c4bf79480843f4aaebd95596bd179) |
| The desk's new USDC ad | [`aaf419c4…3e33`](https://stellar.expert/explorer/testnet/tx/aaf419c474016eec377c5314471061810da31fb4f3423df14fb5675368083e33) |

Every escrow flow was then run again on the new contracts, through the live site (33 of 33 production browser tests passed; the merchant test only after its own ad selector was fixed, because ad 5 and deal 5 matched the same text):

| Flow on escrow v0.7.0 | Tx |
|---|---|
| Buy, USDC (deal 1): released on a proven alert | [`e640bb53…35d7`](https://stellar.expert/explorer/testnet/tx/e640bb53f0f8fad739a8e7b6600037e0a3eabc03cbae8e92c8dd6286dc5b35d7) |
| Buy, EURC (deal 2) | [`93c98e99…8b11`](https://stellar.expert/explorer/testnet/tx/93c98e995830a7d2b1d8ca653871bd877557de1ceae3386d72fddfe055998b11) |
| Buy from the cloud desk (deal 3): its own hosted Teller proves and releases | [`62354dbe…444e`](https://stellar.expert/explorer/testnet/tx/62354dbed1a379108bae1855b3624f2453e04967c9d3b9276f91f6ebb0b8444e) |
| Passkey buyer (deal 4) | [`6cca7f31…f878`](https://stellar.expert/explorer/testnet/tx/6cca7f31cc6c35644ad2e6236c717dd4030e9a5bf21495c58df31ada819af878) |
| Sell (deal 6): the desk's debit proof, then the seller's credit proof releases | [`9fa38494…dc51`](https://stellar.expert/explorer/testnet/tx/9fa38494d128729d1893dd8d2317aa3c17859056acd9941c2b1bd367bb2fdc51), [`4d283fb6…8ccb`](https://stellar.expert/explorer/testnet/tx/4d283fb6ec8250e816b5cb3431178292826248ac2d512b8af13db2f4c7e98ccb) |
| Dispute (deal 7): debit claim, bonded flag, matched bond, arbiter ruling | [`448f15fb…bfcd`](https://stellar.expert/explorer/testnet/tx/448f15fbf8fdf5a0f06949657507bca45e7842add7cde07afeceda3bd721bfcd), [`458aa0fc…2671`](https://stellar.expert/explorer/testnet/tx/458aa0fc520810b6a92f36ac4a463c73f85acba6316c6351c4752f2255852671), [`b7589f04…9574`](https://stellar.expert/explorer/testnet/tx/b7589f048cdfdbbc693ab0a427ecb823dc7bf70794a6a456b962461d07489574), [`600a0dc6…3517`](https://stellar.expert/explorer/testnet/tx/600a0dc6b47d2f03ac94683bf5aa9569af245ced05016b6afeae4282eaca3517) |
| New passkey merchant (deal 8): released by a proof made in that merchant's browser | [`b71203a3…512b`](https://stellar.expert/explorer/testnet/tx/b71203a373396ef58110a8dc268a977adb030c0b3f611c695f686ee1102d512b) |
| Late credit (deal 9): debit claim, flag, then the credit proof closes the dispute and releases | [`0aa5370d…3943`](https://stellar.expert/explorer/testnet/tx/0aa5370d813ae8323237be985e4e9a97486c30a6b530e0ab127d5dd1d9023943), [`e5623584…5bb2`](https://stellar.expert/explorer/testnet/tx/e5623584b69c978bbbaaca50cd2623fc9c3d976cd2a0544e7a820f9787295bb2), [`4fb9a521…84ed`](https://stellar.expert/explorer/testnet/tx/4fb9a521f197ac0c3cbf7f449703854e0237e07d3922efaa9900a24eeb2684ed) |
| Fresh clone run with Docker (deal 10): released by the clone's own desk | [`55baee71…b5c2`](https://stellar.expert/explorer/testnet/tx/55baee71a865847b05ac31cb21281d9ad80c7b2382358d628e4789aad3fab5c2) |
| Unpaid-deal cap (T55, `scripts/open-deal-cap.ts`): the fee relayer opens one buyer's first 3 unpaid deals and refuses the 4th (`OPEN_DEAL_LIMIT`, so no tx) | [`1372174c…5bb1`](https://stellar.expert/explorer/testnet/tx/1372174c2b8b46a378aaf7a88c20e9337d63a799a9cb367e98bdb50a29605bb1), [`bddadfaa…0b44`](https://stellar.expert/explorer/testnet/tx/bddadfaa3f82fa444d799b7129d5a4d1362a0e49e1cd7ae77bf376f941a40b44), [`e56e18ee…5efa`](https://stellar.expert/explorer/testnet/tx/e56e18eec7bf4b0d8e84f588842f81e3b5faafe6ca517e0fa25021e6a3325efa) |
| **Late alert (T54, `scripts/late-alert.ts`, deal 0):** the deal opens; after its 1-hour pay window `refund_expired` is refused (`NotExpired`, #19, in simulation, so no tx); a payment made 305 s after the deadline still releases | [`0a1ff9de…5abb`](https://stellar.expert/explorer/testnet/tx/0a1ff9de22bb7e9cdeaa52192ea1fba615534ddb25a06fa68de19a6cf0b45abb), [`18d07ced…08ee`](https://stellar.expert/explorer/testnet/tx/18d07ced3ddf49b0462f7370f2a89f62abfe9a726058ef114dd7a794ef1308ee) |

Stats, reputation and proof counts on the site read the current escrow, so they restarted from zero on 2026-12-26. The staking-tier and Classic default-release transactions in these docs ran on earlier escrow versions and weren't repeated. Real-bank Run D ran on v0.7.0; Runs A to C came before it.

## Real bank, payer's side (Run C)

**Done (2026-12-26).** A payer proved a real Opay debit alert against a deal at another bank (GTBank), and the escrow accepted it. GTBank's own credit alert for the same transfer then released the USDC.

| Step | Tx / detail |
|---|---|
| A test buyer takes 0.1 USDC from the GTBank ad (ad 3, escrow v0.6.0); the contract picks **₦208.00** (deal 15) | [`5ba35e23…503e`](https://stellar.expert/explorer/testnet/tx/5ba35e2368952529f030912a4f8f4ca9946f9e354e9f60f075fccb3e60ce503e) |
| The owner sends ₦208 from Opay to the GTBank account; Opay emails its signed debit alert | the email stays on the owner's Mac |
| `scripts/real-claim.ts` proves the Opay alert locally (9.5 s) and calls `claim_paid`; deal 15 → `PaidClaimed` | [`1ee14a27…f01e`](https://stellar.expert/explorer/testnet/tx/1ee14a272cf858030bcb2f011998db8564b1a8da18889bf464f18092808bf01e) |
| GTBank's credit alert for the same transfer goes to Teller | **refused at first**, though its DKIM signature is valid: GTBank's mailer had put the soft line break of one fixed sentence at another word, and the circuit accepted only the old position. Nothing was released |
| Fixed circuit `gtb_cred2` proposed through the 2-of-3 governance account (VK sha256 `b91f30565173b490…`, D-045) | [`5a8db88f…1c77`](https://stellar.expert/explorer/testnet/tx/5a8db88f2aa6cbb3c0c11a1f94332c69fb579613597e6d5318e09c7d303e1c77) |
| Circuit activated after the 300 s timelock | [`6e8cfdae…3dc8`](https://stellar.expert/explorer/testnet/tx/6e8cfdae8a490e505060105c508888cbf377f21f6f8bd92c4f6a2014e2fc3dc8) |
| Teller proves the same GTBank alert and calls `release_with_proof`; deal 15 → `Released` | [`1e528c54…4236`](https://stellar.expert/explorer/testnet/tx/1e528c54bfc900bb09c73d504303dda590ddf1fae1fc6f7c309c7c6b5d7d4236) |

### Run D: ₦1,025 on escrow v0.7.0

**Done (2026-12-26).** The first live amount of ₦1,000 or more, again proven from both sides. The two banks write it differently, and both circuits read their own bank's format: GTBank's alert says `NGN 1025`, Opay's says `₦1,025.00`.

| Step | Tx / detail |
|---|---|
| A test buyer takes 0.625 USDC from the GTBank ad (ad 1, escrow v0.7.0); the contract picks **₦1,025.00** (₦1,000 plus a ₦25 unique offset; deal 19) | [`15195534…22e3`](https://stellar.expert/explorer/testnet/tx/15195534a4a16f825ec80dd25ce7f111a1cb888c830253d055e6c1c2f20722e3) |
| The owner sends ₦1,025 from Opay to the GTBank account | both emails stay on the owner's Mac |
| `scripts/real-claim.ts` proves the Opay alert locally (10.6 s) and calls `claim_paid`; deal 19 → `PaidClaimed` | [`7b5997f9…656f`](https://stellar.expert/explorer/testnet/tx/7b5997f9ecabca0347a61fbb2aaf62fdd74781bebcefa60138eafb08d6ff656f) |
| Teller proves GTBank's credit alert (8.6 s) and calls `release_with_proof`; deal 19 → `Released`, about 20 s after the alert reached Teller's folder | [`a774c876…21f1`](https://stellar.expert/explorer/testnet/tx/a774c876ffb5b6329754ba7b1db44e49f50df9680219ac20d44cad27a3ce21f1) |

### Run E: ₦938 on a platform order

**Done (2026-12-28).** The fifth real transfer, made by the owner like the other four. It paid a "use your own bank account" order on [/platforms](https://no-fake-alert.vercel.app/platforms#own-bank), proven from GTBank's credit alert only.

| Step | Tx / detail |
|---|---|
| The owner sends ₦938 from Opay to the GTBank account; GTBank emails its credit alert | the email stays on the owner's Mac |
| The alert is proven and `nfa_attest` marks the order paid (`GTBANK`, 93,800 kobo) | [`bb4d38d4…087a`](https://stellar.expert/explorer/testnet/tx/bb4d38d43577cecc25f9e60a91becd0053d7aad74a2973ce66e1c4f5812e087a) |

## Real bank proof

**Done (2026-12-22).** A real ₦119 bank transfer into a GTBank account, proven from GTBank's own DKIM-signed alert and verified on Stellar testnet. No TestBank, no mock: real naira, the bank's real email, GTBank's public DNS key.

| Step | Tx / detail |
|---|---|
| A platform opens an order on `nfa_attest` for a GTBank account (`scripts/real-order.ts`; the contract picked the unique amount ₦119) | [`ca236c88…02dd`](https://stellar.expert/explorer/testnet/tx/ca236c889721dfec6354288ce7e4b1a4ad8aefd09f78be66b9a444d99b3302dd) |
| The owner sends ₦119 from another bank (Opay) to the GTBank account; GTBank emails its credit alert | the email stays on the owner's Mac (`~/nfa-private/`) |
| Teller (`BANK=GTBANK`, watched folder) checks DKIM, matches the open ₦119 order, proves the alert natively (8.2 s) and submits it | [`f48f8dce…4b83`](https://stellar.expert/explorer/testnet/tx/f48f8dceb49974b2ac54f1904038528e7096034f9030f343bdd76f5c430b4b83) |
| `nfa_attest.is_verified(platform, order)` | `true` |

Public on-chain: the bank (GTBANK), the amount, the account's last 4 digits, the alert's time, a salted hash of the alert address and the alert's nullifier. Nothing else from the email.

What went wrong first, recorded as it happened: Teller's first two attempts failed before reaching the chain. (1) The `bb` binary wasn't on Teller's PATH (fixed with `BB_PATH`). (2) The submission's fee (~484 XLM at testnet's write prices that day) didn't fit a transaction's uint32 fee field; Teller and the SDK now resend such calls as a fee-bump (`invokeWithFeeBump`, D-033). The third attempt verified 19 s after the alert reached Teller's folder. Fee charged: 424.69 testnet XLM, nearly all of it for writing the alert's nullifier and the order's new state at testnet's elevated prices; the same call cost ~1.4 XLM on 2026-12-17 (docs/BENCHMARKS.md).

## Real bank, USDC escrow (Run B)

**Done (2026-12-22).** A USDC escrow deal released by a real GTBank transfer, with no human in the loop: the escrow's `release_with_proof`, not the attestation contract.

| Step | Tx / detail |
|---|---|
| Merchant (`nfa-gtb-merchant`, a test identity) creates a buy-USDC ad for its GTBank account, with the local Teller's key as `teller_signer` (`scripts/real-deal.ts`) | [`6d09b2ec…0465`](https://stellar.expert/explorer/testnet/tx/6d09b2ecf7255030718e40220ff984e01a37ec6382c9ff20e15664c7e8f40465) |
| Liquidity (2 USDC) and bond reserve (1 USDC) | [`5fc30b73…785d`](https://stellar.expert/explorer/testnet/tx/5fc30b739d7e52fe1c36c0c7886bebca4f252ad2832007d0ed099df78d9b785d), [`a669d995…8b29`](https://stellar.expert/explorer/testnet/tx/a669d99579bad5cf3458a016bfacd6d78113f177f0c5440d67c31137b6708b29) |
| Teller heartbeat on ad 8 (the scoped key works) | [`5ec17937…6ad1`](https://stellar.expert/explorer/testnet/tx/5ec17937bf75bb36e88780408b5a71a1fe97677936809f415ebc14f436a06ad1) |
| A test buyer takes 0.1 USDC; the contract picks the unique amount **₦639.00** (deal 30) | [`83b777b1…3da2`](https://stellar.expert/explorer/testnet/tx/83b777b112f8aab7e6e2e4586a1284559fc2d721cca82e65b2139a27aab13da2) |
| The owner sends ₦639 from Opay to the GTBank account; GTBank emails its signed credit alert | the email stays on the owner's Mac |
| Teller matches deal 30, proves the alert locally and calls `release_with_proof` 19 s after the file arrived; deal 30 → `Released`, buyer balance 0.1 USDC | [`96226d8b…e26b`](https://stellar.expert/explorer/testnet/tx/96226d8b4b3de23dad9ac21b17efdd0af89169548f4a4e1f570ae245a511e26b) |

Also observed: the owner first forwarded the older ₦119 alert to the Telegram bot (opt-in upload, D-036). Teller held it: no open deal for ₦119, and that alert's nullifier was already spent. Nothing was released.

## EURC trade (2026-12-26)

Circle's faucet sent 20 testnet EURC to the desk ([`40f3fe06…8cf5`](https://stellar.expert/explorer/testnet/tx/40f3fe0633c2fdf429051a47dccac2b77ce2abf9c13b816477a0eeae40ff8cf5)) and the desk opened its EURC ad (ad 7) by itself. On the live site (`eurc.spec`), a test buyer took 1 EURC (deal 13), a forged alert was blocked, and the genuine TestBank alert released the EURC: [`437133ef…0635`](https://stellar.expert/explorer/testnet/tx/437133ef55308cba00eff857a8cca9d70225b7aaceffe33d759cfab9d1800635).

## Access and Zenith beta circuits (2026-12-27; D-048)

Registered through the 2-of-3 governance account and the timelock. At that point no Access or Zenith key was registered. The two Zenith circuits were replaced the same day (next section).

| Circuit | Proposed | Executed |
|---|---|---|
| Access Bank, RSA-1024: `acc_cr1024` (VK sha256 `7a35a89c827ed470…`) | [`6961fc1d…3d3e`](https://stellar.expert/explorer/testnet/tx/6961fc1d29f6c673a0b7b435b134ab1cab5be680a76970342117d50785963d3e) | [`d37878c5…e0a3`](https://stellar.expert/explorer/testnet/tx/d37878c57cccb09c7ba34c4529979c0aa61df4ae949698aa6814b3a38e6ae0a3) |
| Access Bank, RSA-2048: `acc_cr2048` (VK sha256 `cdaa77d26d7ed5cf…`) | [`1b9ab9c3…3315`](https://stellar.expert/explorer/testnet/tx/1b9ab9c3e8b2bcdd28793da4b3dd203c6f3c95a2bd81011e27313c6b8f253315) | [`10ef1654…ffb5`](https://stellar.expert/explorer/testnet/tx/10ef1654131c27a0132c8f3f0a211447538cc9506dc8a6846668429bbed0ffb5) |
| Zenith Bank, RSA-1024: `zen_cr1024` (VK sha256 `75afea645cec56e6…`) | [`c90ae971…eb1f`](https://stellar.expert/explorer/testnet/tx/c90ae97128ed13aff422145cadf352cd9e263f27493a792066fda11ed5e5eb1f) | [`e050f8e6…4ce8`](https://stellar.expert/explorer/testnet/tx/e050f8e6e8b71396a6d1edf0349ba3e6db1ed10dbc404769ad0e023a4f9e4ce8) |
| Zenith Bank, RSA-2048: `zen_cr2048` (VK sha256 `6d41acc98d314536…`) | [`fab49b92…9dd9`](https://stellar.expert/explorer/testnet/tx/fab49b9275ed40326361603c00da958af75a23609ce2a4c91be2698665aa9dd9) | [`5a8c02aa…288f`](https://stellar.expert/explorer/testnet/tx/5a8c02aa241fd0bc8f62af3717222f8264fcb2f9c0c605edaeaefa4383a3288f) |

`pnpm --filter @nofakealert/scripts beta-banks` proves one fictional alert per circuit (throwaway keys) and asks the live contracts, read-only: the verifier accepted all four, and the registry knew none of the keys. The script now covers the two Access circuits.

## Zenith credit alerts (2026-12-27; D-049)

| Step | Transaction |
|---|---|
| Circuit `zenith_cr` (VK sha256 `b5fe29278c69c127…`) proposed, then executed after the timelock | [`1e957740…f8b4`](https://stellar.expert/explorer/testnet/tx/1e957740121e5e86b88886863c14301094fdf0dec6689521fe58dc713368f8b4), [`969942d6…be89`](https://stellar.expert/explorer/testnet/tx/969942d6368ff4e4e5132ff9c530f4130cc4353835d220e8ca9dcb8191d3be89) |
| Zenith's key (`selector1`, RSA-2048, from its public DNS) proposed, then executed after the timelock | [`e52b10bd…4075`](https://stellar.expert/explorer/testnet/tx/e52b10bd5730f78cd3d33763279f784c735292d006f626829ab2d71c3ff34075), [`29215caa…270f`](https://stellar.expert/explorer/testnet/tx/29215caaded996e833f39ea0cff309050a814d437e48a6b59549ca22d4b4270f) |
| Guessed circuits `zen_cr1024` and `zen_cr2048` revoked | [`fdd1ba31…3eb6`](https://stellar.expert/explorer/testnet/tx/fdd1ba312d87f790743a7de40cc2007ea7f5bd491f423d20656a32b0756b3eb6), [`08a214f5…7414`](https://stellar.expert/explorer/testnet/tx/08a214f508d105b7e46f687a45f69e5cff4f85c2e98832f38044a41302277414) |

A **real Zenith credit alert** was proven locally, natively and in a browser. `checkReceipt` against the live contracts (read-only): the verifier accepted the proof and the registry recognised the key as Zenith's. **No transaction was made with that proof,** so there is no hash for it, and no real Zenith transfer has paid an order yet.
