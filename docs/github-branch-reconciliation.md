# Remote branch reconciliation and cleanup

User-authorized cleanup, December 26, 2026. Audit compared remote branches against actual protected default 637b81d45b762a69df689ad9ec39fd89210c6225. The initial inventory was 78 remote branches. The first batch removed 60 proven integrated branch references and independently confirmed that all 60 were absent; 18 remained. Local worktrees were not removed.

Protected and explicitly live branches were excluded; open PR heads/bases and fresh branch protection were checked before removal. Exact expected remote SHA was required, using atomic conditional leases so changed refs would stop the batch. For non-ancestor squash/merged-head PRs, exact branch changed-path contents and stable cumulative patch identity were verified against an actual default ancestor. No PR merge or deletion was inferred merely from branch name.

## Verified first deletion batch

| Removed remote branch | Head at deletion | Integration proof | Merged PR |
| --- | --- | --- | --- |
| `codex/account-job-post-contract-release` | `8be12d591ea0288ecba74dc519a72275bd298b72` | head ancestor | 1466 |
| `codex/admin-payment-payout-dto` | `44ed01c6f583faa228c87ba62ee782c75ae689cd` | head ancestor | 1435 |
| `codex/affiliate-payout-replay-scope` | `74f8dc9e7bf5a5f077ca68c065c828f11abd62a4` | exact integrated changed-path tree and stable net patch | 1437 |
| `codex/affiliate-supplier-currency-fix` | `16a019d00585f9dbda0685442d37ddd5d4c97d59` | head ancestor | 1440 |
| `codex/brand-hq-aggregate-scope` | `69a641d994821c794826393ab5af0b38addfcbab` | head ancestor | 1458 |
| `codex/company-pages-redesign` | `41fd6d008ef6df162604950f7986631810a18c96` | head ancestor | 1417 |
| `codex/consulting-revenue-currency-integrity` | `edda305d922353cc72800b115b5c802a1a0045eb` | head ancestor | Default ancestry |
| `codex/consulting-ux-release` | `78bcfb0dbceb2fc01b356b961e658788541e4905` | head ancestor | 1455 |
| `codex/credit-ux-phase-1` | `63e1052c34afb10c03383ce2e553855584541f1e` | exact integrated changed-path tree and stable net patch | 1450 |
| `codex/credit-ux-phase-2` | `dfab8fcc9074c61be85d5afb4a1621b0080263fd` | exact integrated changed-path tree and stable net patch | 1451 |
| `codex/credit-ux-phase-3` | `da3695c186967507867000cfb6dbdaeec789f639` | exact integrated changed-path tree and stable net patch | 1452 |
| `codex/discover-visibility-scope` | `f620c276e839a676f89a2703a9a10fbee2a19dd3` | head ancestor | 1463 |
| `codex/explore-helper-exact-currency-release` | `6a5863bce7cd7539fbff43e8b6d2a1f016bf3a5c` | head ancestor | Default ancestry |
| `codex/explore-marketplace-currency-release` | `ba94d58ae24c4e4a50ee46dd5462e2821c2dd336` | head ancestor | Default ancestry |
| `codex/explore-marketplace-payment-safety` | `1d4da87dde8b072cb3b528caafcde0f01e63462f` | head ancestor | 1464 |
| `codex/food-restaurant-ux-phase-1` | `1f2e978e73687cfe6cc8182679fd1ea28674ae3c` | exact integrated changed-path tree and stable net patch | 1419 |
| `codex/food-restaurant-ux-phase-2` | `dd97411c044cef19f7a6107dabbc6c75cbe392ac` | exact integrated changed-path tree and stable net patch | 1420 |
| `codex/food-restaurant-ux-phase-3` | `828fe79f0daf8b517ec3b7343104821c9022a362` | exact integrated changed-path tree and stable net patch | 1423 |
| `codex/food-restaurant-ux-phase-4` | `410a7911d6834e230ba0d9270b826a310fe2ad83` | exact integrated changed-path tree and stable net patch | 1436 |
| `codex/food-restaurant-ux-phase-5` | `e41c99031e954b69cfdd1ca96e0d615cb82805ba` | exact integrated changed-path tree and stable net patch | 1443 |
| `codex/food-restaurant-ux-phase-6` | `1e5203282ee04a023e337446edb894a50ee5f57c` | exact integrated changed-path tree and stable net patch | 1444 |
| `codex/food-visual-acceptance-core` | `5da59df8dcdfeb0cb68d69633b6fb91c7f4045ff` | head ancestor | 1461 |
| `codex/footer-account-redesign` | `7f29da6e1a541fe81efefbaaf58adc42ad640875` | head ancestor | 1467 |
| `codex/footer-explore-redesign` | `cb4ffba7ac8d98c178e8f4086338edd03ac9a9dd` | head ancestor | 1465 |
| `codex/footer-services-contract-release` | `87aa22a6d2e9a8082635ebd95a5fbbebc6688c30` | head ancestor | 1468 |
| `codex/franchise-agreement-integrity` | `611bcefc9a34d4b5e5abbe8e4c7dde2623156aa7` | head ancestor | Default ancestry |
| `codex/franchise-location-agreement-scope-fix` | `580ac3abc60e70bf6e55bf2886be7d92e92afa2a` | head ancestor | 1459 |
| `codex/franchise-ux-release` | `5deb114884d8c475ad6072482ba0ba10b252a14b` | head ancestor | 1456 |
| `codex/invest-agreement-integrity` | `65e360806419a473d245d0111fa065c2656858af` | head ancestor | 1438 |
| `codex/invest-ux-phase` | `b6f538f641d4eebda5b219902ce98832675bfdf7` | head ancestor | 1453 |
| `codex/investor-report-freshness-fix` | `1d70857b850006f39699e0194d395f23be561e20` | head ancestor | 1439 |
| `codex/invoice-card-intent-safety` | `8ca7bebe738872c5dde880d474b19d22a92f4304` | head ancestor | 1432 |
| `codex/invoice-receipt-currency-dto` | `d6a8d4a45fca0cd444d5720eb764c6ee0a9fbe10` | head ancestor | 1433 |
| `codex/lender-funding-replay` | `b002c54e2cf3b05fe692da74d87ca3b4e233214e` | head ancestor | 1441 |
| `codex/logistics-campaign-draft-read-fix` | `d039cd027c2f42ba234c31d73e4f794eee91dcf8` | head ancestor | 1425 |
| `codex/logistics-count-scope-fix` | `3527f9a1a8c9cef2b0d64cd425adfd32adc751e0` | exact integrated changed-path tree and stable net patch | 1426 |
| `codex/logistics-lane-zero-markup-fix` | `6aa7762ea1da06430aa7cee43a28ff182997defe` | head ancestor | 1430 |
| `codex/logistics-money-input-fix` | `f9d30cc98fe145fa4c694d071481d81be1019ae3` | head ancestor | 1428 |
| `codex/logistics-po-money-alias-gate` | `3fdf45f59710a967e3d92c90bdb560af24322a96` | exact integrated changed-path tree and stable net patch | 1429 |
| `codex/logistics-procurement-program-lookup-fix` | `8080a88392e4e54d44399fa85328ccff95d499df` | head ancestor | 1424 |
| `codex/logistics-receipt-quantity-fix` | `3ec23311146ff553317dff1b77ce5eec910d113f` | head ancestor | 1431 |
| `codex/logistics-shipment-detail-fix` | `b0e65eb341bf4d8a922102e6b029aee658b4f58f` | head ancestor | 1427 |
| `codex/logistics-ux-phase-1` | `4743ed1fd57bbef4d16d107c41cbb84ae8aca1f8` | exact integrated changed-path tree and stable net patch | 1445 |
| `codex/logistics-ux-phase-2a` | `c999d04d5f7dfb8f1b04f91d6d4c1e82f1c07616` | exact integrated changed-path tree and stable net patch | 1446 |
| `codex/logistics-ux-phase-2b` | `30d0a30bdad4e675a610464624fa2da27be53e6e` | exact integrated changed-path tree and stable net patch | 1447 |
| `codex/logistics-ux-phase-3` | `6f1accb6bcf6a6e0b0b219891b70f0a8f47c6aab` | exact integrated changed-path tree and stable net patch | 1448 |
| `codex/logistics-ux-phase-4` | `7cd6b5e42436735974d2fa6598db932be3f311a9` | exact integrated changed-path tree and stable net patch | 1449 |
| `codex/media-ux-sector` | `ded3cbfccdedcbf7ff2491b6ff93467b8ae2e1ca` | exact integrated changed-path tree and stable net patch | 1454 |
| `codex/merchant-discount-currency-fix` | `118ef8bf2a2eb0604a200076b4f9f4fb57d8c10a` | exact integrated changed-path tree and stable net patch | 1422 |
| `codex/merchant-support-visual-acceptance` | `d05d8181810066ebc8d59a1b47d5be626236eaca` | head ancestor | 1462 |
| `codex/messages-footer-mobile-layout` | `9c8c1d06b57783bd1e85496554fa6a236e4d770e` | head ancestor | 1416 |
| `codex/resources-pages-redesign` | `184e2f89be785ff47969c54abd8c7171531f4ce8` | exact integrated changed-path tree and stable net patch | 1418 |
| `codex/restaurant-credit-amount-conversion-fix` | `aba1ef5f63dbc53d79dedb68f88d966b4822c89b` | exact integrated changed-path tree and stable net patch | 1421 |
| `codex/restaurant-support-replay-fix` | `9c5749c561cd44a0825995ea9ca361e62c25f171` | head ancestor | 1460 |
| `codex/restaurant-temperature-scope-fix` | `024410fd035d673efdc2b574672c84c8783add56` | head ancestor | 1457 |
| `codex/super-money-recent-currency` | `7f447e200961ccf08c1fbab6ccb19ffccadc4b1f` | head ancestor | 1434 |
| `codex/unified-monthly-statements` | `f33734dfa0b3191da52f7f7d8ef01ed7b425eb83` | head ancestor | 1414 |
| `codex/verified-design-fixes-integration` | `9b75fa1d844d98e7986ccaca267d5d1b83e4ebe6` | head ancestor | 1442 |
| `fix/messages-actions-menu` | `602dd45f6cf6f72f90d3c33140cbf6e29608e808` | head ancestor | 1409 |
| `fix/messages-menu-escape` | `d18d344116e5c5c61dae913cf66848648653253e` | head ancestor | 1411 |

## Priority safeguards already present (no duplicate PR required)

- Affiliate replay scope: [PR #1437](https://github.com/oxsteed/old-file/pull/1437); exact affected files matched default; 22/22 targeted synthetic tests passed.
- Logistics PO money alias: [PR #1429](https://github.com/oxsteed/old-file/pull/1429); exact merged patch and current fail-closed route gates; 160/160 targeted synthetic tests passed.
- Logistics count scope: [PR #1426](https://github.com/oxsteed/old-file/pull/1426); exact merged patch and current scoped counts; 75/75 targeted synthetic tests passed.

## Remaining after first batch

The final count and subsequent releases/deletions will be recorded after protected merges. These 18 references were preserved at this checkpoint:

- `backup`
- `codex/axios-dependabot-remediation`
- `codex/footer-legal-redesign`
- `codex/footer-services-redesign`
- `codex/footer-support-redesign`
- `codex/practice-account-sandbox`
- `codex/services-pricing-contract`
- `codex/verified-next-sector-stack`
- `codex/verified-next-sector-stack-v2`
- `codex/verified-ux-stack`
- `codex/verified-ux-stack-v2`
- `codex/verified-ux-stack-v3`
- `codex/verified-ux-stack-v4`
- `codex/verified-ux-stack-v5`
- `codex/verified-ux-stack-v6`
- `dependabot/npm_and_yarn/client/npm_and_yarn-f1a857756a`
- `feat/i18n-15-language-parity`
- `old-files-claude`

## Verified second deletion batch

Nine pricing/phase-stack originals were verified against historical default trees or later superseding revisions. Four exact cumulative changed-path trees were present contemporaneously in default; five older stack versions were semantically superseded, with no substantive feature remaining. The earlier food promotion/discount paths were exact at #1420 then corrected by #1422, later admin overflow and fixture changes integrated, localization keys preserved, and newer registry/docs accepted. No newer or unique work was discarded. All 69 exact pre-deletion commits were retained by local archival refs for reproducible recovery, without retaining remote branches.

| Removed remote branch | Exact head at deletion | Integration proof |
| --- | --- | --- |
| `codex/services-pricing-contract` | `1b86fa78776ebba07a2716f31906f23d38f65fc2` | EXACT_CUMULATIVE_PATH_TREE_AT_HISTORIC_DEFAULT: #1468 — All 4 branch-net changed path entries simultaneously identical at historical default 637b81d45b762a69df689ad9ec39fd89210c6225; no residual merge-resolution differences |
| `codex/verified-next-sector-stack` | `7b8c1c62932169d72a79fdf3b3db40420b315aa3` | EXACT_CUMULATIVE_PATH_TREE_AT_HISTORIC_DEFAULT: #1456 — All 58 branch-net changed path entries simultaneously identical at historical default 7a43279d3d19a771c56554412fba6c454f0cb549; no residual merge-resolution differences |
| `codex/verified-next-sector-stack-v2` | `dc22718caf7beee84fe143e0f773e1ea695fc519` | EXACT_CUMULATIVE_PATH_TREE_AT_HISTORIC_DEFAULT: #1456 — All 60 branch-net changed path entries simultaneously identical at historical default 7a43279d3d19a771c56554412fba6c454f0cb549; no residual merge-resolution differences |
| `codex/verified-ux-stack` | `a7f4f76bab35605d963a0f8a2d33ab8477e8df75` | SEMANTICALLY_SUPERSEDED_BY_VERIFIED_DEFAULT_REVISION: #1418/#1420/#1422/#1444/#1446/#1447/#1451/#1453 — 441/468 net path entries historically exact (439 simultaneous at #1453); 2 earlier promo/discount entries matched #1420, superseded by #1422; 27 remaining blob differences reviewed: strengthened fixture assertions, localization key split, additive locale/registry keys zero removed, Resource copy revisions, newer RTL CSS/test and documentation. No residual substantive feature. |
| `codex/verified-ux-stack-v2` | `724b26393648973dc73a24e1491a947fdc4b414f` | SEMANTICALLY_SUPERSEDED_BY_VERIFIED_DEFAULT_REVISION: #1451/#1453 — 314/316 branch net paths exact at #1453; only CreditAdminExperience.css and creditAdminMoneyExperience.browser-check.cjs differ. Earlier layout/test versions superseded by 5f1fc5f4b and dfab8fcc9, exact default #1451; reviewed changes add overflow constraints/stronger tests without removing business logic. |
| `codex/verified-ux-stack-v3` | `d4935c35f78f2f115a378cc7723170ea0ccdceac` | SEMANTICALLY_SUPERSEDED_BY_VERIFIED_DEFAULT_REVISION: #1451/#1453 — 316/318 branch net paths exact at #1453; only CreditAdminExperience.css and creditAdminMoneyExperience.browser-check.cjs differ. Earlier layout/test versions superseded by 5f1fc5f4b and dfab8fcc9, exact default #1451; reviewed changes add overflow constraints/stronger tests without removing business logic. |
| `codex/verified-ux-stack-v4` | `d145e2b62a27b3757323d27b65588e4b9144c586` | SEMANTICALLY_SUPERSEDED_BY_VERIFIED_DEFAULT_REVISION: #1451/#1453 — 205/207 branch net paths exact at #1453; only CreditAdminExperience.css and creditAdminMoneyExperience.browser-check.cjs differ. Earlier layout/test versions superseded by 5f1fc5f4b and dfab8fcc9, exact default #1451; reviewed changes add overflow constraints/stronger tests without removing business logic. |
| `codex/verified-ux-stack-v5` | `86df78c4998c9bbb78d467344c1d8c0f188b3620` | SEMANTICALLY_SUPERSEDED_BY_VERIFIED_DEFAULT_REVISION: #1451/#1453 — 136/138 branch net paths exact at #1453; only CreditAdminExperience.css and creditAdminMoneyExperience.browser-check.cjs differ. Earlier layout/test versions superseded by 5f1fc5f4b and dfab8fcc9, exact default #1451; reviewed changes add overflow constraints/stronger tests without removing business logic. |
| `codex/verified-ux-stack-v6` | `538be9ca1caf10d0e676f11dd5cce73750665553` | EXACT_CUMULATIVE_PATH_TREE_AT_HISTORIC_DEFAULT: #1453; phase #1451/#1452 — All 138 branch-net changed path entries simultaneously identical at historical default f4e60ada44a8d31317483d64aa84648b7c5cbeeb; no residual merge-resolution differences |

After the second batch, **69 of 78 remote branches were confirmed absent; nine remained**. No protected or open-PR branch was removed.

- `backup`
- `codex/axios-dependabot-remediation`
- `codex/footer-legal-redesign`
- `codex/footer-services-redesign`
- `codex/footer-support-redesign`
- `codex/practice-account-sandbox`
- `dependabot/npm_and_yarn/client/npm_and_yarn-f1a857756a`
- `feat/i18n-15-language-parity`
- `old-files-claude`

Outstanding branch releases remain protected until actual merge. The superseded client-only Dependabot PR #1279 must be closed only once the client-and-server Axios remediation lands. The final branch count after those releases is still pending.

## Final release reconciliation (through December 26, 14:08 ET)

The two money-safety branches and logistics scope branch were already integrated before cleanup: [affiliate payout replay scope #1437](https://github.com/oxsteed/old-file/pull/1437), [PO money alias gate #1429](https://github.com/oxsteed/old-file/pull/1429) and [logistics count scope #1426](https://github.com/oxsteed/old-file/pull/1426). Replayed 257 synthetic regression checks across those integrations; no duplicate PRs were necessary.

| Removed remote branch | Exact archived head | Integration proof |
| --- | --- | --- |
| `codex/footer-support-redesign` | `f3f711e1ebbbe8f911e675bd94648d976596bd5b` | [#1470](https://github.com/oxsteed/old-file/pull/1470), default ancestor `dd057c3693a2b687e3f16345093f5f6878ca9eb0`; merged 18:14 UTC |
| `codex/footer-legal-redesign` | `3935156d1fdfbc07de6edcbd4b625c3cd4266be5` | [#1471](https://github.com/oxsteed/old-file/pull/1471), default ancestor `9977d1f33d482c9dcdbb607c133d2a56c9244673`; merged 19:08 UTC |

All required CI and CodeQL completed successfully before each retirement. Exact remote heads, default ancestry, no protection or open PR reference, and local archive refs were verified before conditional atomic deletion. **71 of the original 78 remote refs retired, seven remaining.** The Services branch (#1469) remains intentionally preserved, despite being merged, as explicitly requested by the owner. The last two candidates are the Axios remediation and superseded Dependabot ref, pending actual protected merge of this release. Final verification and count must be recorded after merge, not assumed from this report.
