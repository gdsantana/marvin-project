# Changelog

## [0.14.0](https://github.com/gdsantana/marvin-project/compare/v0.13.0...v0.14.0) (2026-12-31)


### Features

* **landing:** gráfico animado no Hero e novas transições ([#73](https://github.com/gdsantana/marvin-project/issues/73)) ([ef76b03](https://github.com/gdsantana/marvin-project/commit/ef76b03ad58b19f7040b3e954ef634f29b8998b7))
* **pluggy:** integrar com o Pluggy Passport sem duplicar lançamentos ([#80](https://github.com/gdsantana/marvin-project/issues/80)) ([f0b9526](https://github.com/gdsantana/marvin-project/commit/f0b9526a850955e15dadd6b48717e50b1274b2ea))
* **pluggy:** start the reconciliation when Pluggy sends a notice ([#81](https://github.com/gdsantana/marvin-project/issues/81)) ([b4c2d5b](https://github.com/gdsantana/marvin-project/commit/b4c2d5bb7541d7af5a88796b403c06bb998821c5))
* **web,mcp:** simplify the finance dashboard and close MCP read gaps ([#74](https://github.com/gdsantana/marvin-project/issues/74)) ([ca1e75c](https://github.com/gdsantana/marvin-project/commit/ca1e75c36a1132f8bb889f7d2aced6cab593f949))
* **web:** add richer reports with transactions by category ([#71](https://github.com/gdsantana/marvin-project/issues/71)) ([fd2c84f](https://github.com/gdsantana/marvin-project/commit/fd2c84f1eeca1c691d027cfa8c0efd443425c198)), closes [#32](https://github.com/gdsantana/marvin-project/issues/32)
* **web:** melhorar o uso do painel no celular ([#78](https://github.com/gdsantana/marvin-project/issues/78)) ([4697a6e](https://github.com/gdsantana/marvin-project/commit/4697a6e55190877ed9a5390d161ae347d7661ffc))
* **web:** use the reports monthly chart on the overview ([#75](https://github.com/gdsantana/marvin-project/issues/75)) ([af3de4c](https://github.com/gdsantana/marvin-project/commit/af3de4c583feddb0536b89685eb0bb6758bc8dba))


### Bug Fixes

* **web:** keep chart colors and ids stable when reloading reports and investments ([878ab53](https://github.com/gdsantana/marvin-project/commit/878ab5393ad299d7cbf4a50e1b0dc21044d28fbd))
* **web:** prevent segmented control scrollbars and align selectors ([e88f40d](https://github.com/gdsantana/marvin-project/commit/e88f40d4725cf4d5dad2a22ee2daf7157e30e983))


### Performance Improvements

* **web,mcp:** load screens and analyses in bulk with fewer calls ([#76](https://github.com/gdsantana/marvin-project/issues/76)) ([101b949](https://github.com/gdsantana/marvin-project/commit/101b949b0c4e0c25c070ee7a72cd80570a5e72a2))

## [0.13.0](https://github.com/gdsantana/marvin-project/compare/v0.12.0...v0.13.0) (2026-12-17)


### Features

* **investments:** redesign dashboard and share portfolio and reserve cards with home ([549962f](https://github.com/gdsantana/marvin-project/commit/549962f203f0c9eac651e5d5dc93a4ff391617ec))
* **web:** standardize controls, animated tabs and dropdown menus ([e2b8e6d](https://github.com/gdsantana/marvin-project/commit/e2b8e6ddf72fd1cd11b074d0e84727fe701816d8))

## [0.12.0](https://github.com/gdsantana/marvin-project/compare/v0.11.1...v0.12.0) (2026-12-16)


### Features

* **investments:** show portfolio, reserve and checking account shares ([4033b2b](https://github.com/gdsantana/marvin-project/commit/4033b2bbf00e2c356d3e6f326635e0c0df21d190))


### Bug Fixes

* **demo:** serialize in-memory transactions and show recent entries first ([d623e18](https://github.com/gdsantana/marvin-project/commit/d623e181916c30fe14335b97c84aa7c4bd6b1a1c))
* **investments:** reclassify reserves while preserving opening cash and liquidity ([335ef02](https://github.com/gdsantana/marvin-project/commit/335ef025aabbf385b64205a657617dac59121339))
* **investments:** separate brokerage transfers from asset purchases and realized returns ([276c461](https://github.com/gdsantana/marvin-project/commit/276c4619165e9a6373ecee0d1f170af67040ac0a))
* **mcp:** expose reserve reclassification and report the deployed version ([a69b283](https://github.com/gdsantana/marvin-project/commit/a69b283779c2f218553b6e50c40dc7d9fec9afdd))
* **web:** consolidate workspace load errors into one responsive alert ([8a56ff4](https://github.com/gdsantana/marvin-project/commit/8a56ff43ee0a2c3c02af662fccfd6ee46cefca72))
* **web:** edit reserve allocations and reload conflicting positions in the dashboard and demo ([a0413d3](https://github.com/gdsantana/marvin-project/commit/a0413d3cd82e2dadd880af209460b6b8eac23fff))

## [0.11.1](https://github.com/gdsantana/marvin-project/compare/v0.11.0...v0.11.1) (2026-12-16)


### Bug Fixes

* **investments:** show allocation for reported asset classes ([8c3ff6e](https://github.com/gdsantana/marvin-project/commit/8c3ff6e9590a243fad2de3bcab54013c0ae7bfe2)), closes [#66](https://github.com/gdsantana/marvin-project/issues/66)

## [0.11.0](https://github.com/gdsantana/marvin-project/compare/v0.10.1...v0.11.0) (2026-12-16)


### Features

* improve landing and add interactive demo ([#58](https://github.com/gdsantana/marvin-project/issues/58)) ([ecbca2d](https://github.com/gdsantana/marvin-project/commit/ecbca2dd4854fae0157b1a2f94fe368e691d366c))
* **investments:** add emergency reserve and asset lots ([#64](https://github.com/gdsantana/marvin-project/issues/64)) ([c18d122](https://github.com/gdsantana/marvin-project/commit/c18d122dc0b6fcd4f3ea903eb87f4e00896a7415))

## [0.10.1](https://github.com/gdsantana/marvin-project/compare/v0.10.0...v0.10.1) (2026-12-15)


### Bug Fixes

* **mcp:** corrige a resolução dos contratos na inicialização do servidor ([#61](https://github.com/gdsantana/marvin-project/issues/61)) ([85d0471](https://github.com/gdsantana/marvin-project/commit/85d0471d0e88466d84658a2b949e4165a0d820cd))

## [0.10.0](https://github.com/gdsantana/marvin-project/compare/v0.9.0...v0.10.0) (2026-12-15)


### Features

* adiciona histórico manual da carteira de investimentos ([#56](https://github.com/gdsantana/marvin-project/issues/56)) ([ecf2c85](https://github.com/gdsantana/marvin-project/commit/ecf2c8555322613e53330d80b3b0dc39694c2374))
* integra Meu Pluggy ao Marvin ([dec6b2b](https://github.com/gdsantana/marvin-project/commit/dec6b2baf6865ef455f0e109a8f1ddf2fdd0245f))

## [0.9.0](https://github.com/gdsantana/marvin-project/compare/v0.8.0...v0.9.0) (2026-12-05)


### Features

* **web:** adiciona mês financeiro ao dashboard ([#53](https://github.com/gdsantana/marvin-project/issues/53)) ([6517323](https://github.com/gdsantana/marvin-project/commit/65173234929db08406e9615d360e70006db7b15a))

## [0.8.0](https://github.com/gdsantana/marvin-project/compare/v0.7.0...v0.8.0) (2026-11-30)


### Features

* registra caixa, aportes e abertura de investimentos ([#50](https://github.com/gdsantana/marvin-project/issues/50)) ([8728b96](https://github.com/gdsantana/marvin-project/commit/8728b9631d9025b8183c86516ac61df38d872863))

## [0.7.0](https://github.com/gdsantana/marvin-project/compare/v0.6.0...v0.7.0) (2026-11-29)


### Features

* **web:** refina a interface financeira e padroniza a navegação por período ([4fab1ac](https://github.com/gdsantana/marvin-project/commit/4fab1acf3439201768dd4b3302a3a098f01b68ba))

## [0.6.0](https://github.com/gdsantana/marvin-project/compare/v0.5.0...v0.6.0) (2026-11-28)


### Features

* **db:** add operational financial wipe ([614fa19](https://github.com/gdsantana/marvin-project/commit/614fa19e0e24162aed2a7ba74e9a8fe90adece44))
* **scripts:** add -y flag and translate update-homelab to English ([#46](https://github.com/gdsantana/marvin-project/issues/46)) ([7c73033](https://github.com/gdsantana/marvin-project/commit/7c73033e9aab3f69e9e761cafea6620ea6adbfa7))

## [0.5.0](https://github.com/gdsantana/marvin-project/compare/v0.4.1...v0.5.0) (2026-11-28)


### Features

* permite corrigir o vínculo da dívida inicial do cartão ([#44](https://github.com/gdsantana/marvin-project/issues/44)) ([731e2aa](https://github.com/gdsantana/marvin-project/commit/731e2aa34094dff983901bd3b61be2f224c3ed61))

## [0.4.1](https://github.com/gdsantana/marvin-project/compare/v0.4.0...v0.4.1) (2026-11-27)


### Bug Fixes

* sinaliza dívida inicial sem vínculo na fatura ([#41](https://github.com/gdsantana/marvin-project/issues/41)) ([bc380f8](https://github.com/gdsantana/marvin-project/commit/bc380f854a60b209eca517816983594c8b001bb8))

## [0.4.0](https://github.com/gdsantana/marvin-project/compare/v0.3.0...v0.4.0) (2026-11-26)


### Features

* **web:** suaviza navegação e atualizações com skeletons estáveis ([f5c54e0](https://github.com/gdsantana/marvin-project/commit/f5c54e080cb078c536ba4cd2f3214988ba45d05b))
* **web:** suaviza navegação e atualizações com skeletons estáveis ([2eac94d](https://github.com/gdsantana/marvin-project/commit/2eac94d6f85659a9408cc59161a34f0233c00804))


### Bug Fixes

* inclui dívida inicial na fatura do cartão ([4a211b1](https://github.com/gdsantana/marvin-project/commit/4a211b1cee48b4b598905e0a3e92a01b020b7993))
* inclui dívida inicial na fatura do cartão ([c06f996](https://github.com/gdsantana/marvin-project/commit/c06f996eddac5c9c25fb92ce5937e7580807c0ec))

## [0.3.0](https://github.com/gdsantana/marvin-project/compare/v0.2.2...v0.3.0) (2026-11-19)


### Features

* atualiza dashboard em tempo real ([c6fd6b5](https://github.com/gdsantana/marvin-project/commit/c6fd6b5807b07758fd1a8c52151def59fedc2827))
* report spending by account and payment method ([7314064](https://github.com/gdsantana/marvin-project/commit/731406484994b1b2a5200071082ab078a855d3d1))
* visualizar gastos por conta e meio de pagamento ([6a7bfc4](https://github.com/gdsantana/marvin-project/commit/6a7bfc46078eca30c40cf1a8e01df900955d92f3))
* **web:** refinar interface do painel e relatórios ([4038488](https://github.com/gdsantana/marvin-project/commit/4038488e4772812484f5e5a0ffa5bb0708304d02))
* **web:** refine dashboard and reports interface ([c33a5e3](https://github.com/gdsantana/marvin-project/commit/c33a5e3c0c46775cea0fd83f30f8e8581f3e51f0))

## [0.2.2](https://github.com/gdsantana/marvin-project/compare/v0.2.1...v0.2.2) (2026-11-14)


### Bug Fixes

* allow opening balance correction through UI and MCP ([6d6efa6](https://github.com/gdsantana/marvin-project/commit/6d6efa6d08dad4446597231b717cf529842d1aad))

## [0.2.1](https://github.com/gdsantana/marvin-project/compare/v0.2.0...v0.2.1) (2026-11-14)


### Bug Fixes

* **deploy:** update public releases without GitHub CLI ([a61a9d7](https://github.com/gdsantana/marvin-project/commit/a61a9d7bc965e59389fe0eec60491e20c1f795ca))

## [0.2.0](https://github.com/gdsantana/marvin-project/compare/v0.1.0...v0.2.0) (2026-11-14)


### Features

* add manual statement adjustments as monthly expenses ([31e80c3](https://github.com/gdsantana/marvin-project/commit/31e80c37735828eb38e33497e5727ff2027d562f))
* adiciona landing page e instalação via curl ([3b66a32](https://github.com/gdsantana/marvin-project/commit/3b66a32dbe5bc198c046a96652e126ddb0348b45))
* adicionar ajuste manual de fatura como despesa do mês ([1b32acc](https://github.com/gdsantana/marvin-project/commit/1b32acc90269d757028d1597a7c6008d2a6808ea))
* landing page e instalação via curl ([5a8ec42](https://github.com/gdsantana/marvin-project/commit/5a8ec42c3d5e96ecce350f396569a5a0bab0ac6b))


### Bug Fixes

* repete prompts inválidos e seleciona portas livres na instalação ([c0b29b7](https://github.com/gdsantana/marvin-project/commit/c0b29b7a1bb7b59906936266ba060eaf992b8d83))
* unifica instalador com validação interativa e seleção de portas ([1c31b8f](https://github.com/gdsantana/marvin-project/commit/1c31b8f6d02b35cbba0cc445a50104a6d539a2c8))

## 0.1.0 (2026-11-14)


### Features

* add development database seed and cleanup ([708bfbb](https://github.com/gdsantana/marvin-project/commit/708bfbb484c4ea9cc785944ef7ba356bc7570023))
* add financial reports by category ([a31851a](https://github.com/gdsantana/marvin-project/commit/a31851a9b03506a91087a6f21c141ba3eae7a438))
* automatiza releases e deploy no homelab ([21b97d0](https://github.com/gdsantana/marvin-project/commit/21b97d044a6527d50fe3b97d7ed328bda00e43b6))
* automatiza releases e deploy no homelab ([aa7ebf0](https://github.com/gdsantana/marvin-project/commit/aa7ebf0bc3cb1012f3f180c1e92f7bc02ebfd582))
* implement finance MVP and responsive web UI ([c7947c2](https://github.com/gdsantana/marvin-project/commit/c7947c26def5cf2fccbdcfa6c502837ed64bffab))
* implementa login local com usuário e sessões revogáveis ([2c9143a](https://github.com/gdsantana/marvin-project/commit/2c9143aff359b39e0844ba5a263fc1f91d745bbb))
* login com usuário, sessões revogáveis e layout responsivo ([457dd2d](https://github.com/gdsantana/marvin-project/commit/457dd2df9a74a833be2d9b7ef022682085e850cd))
* simplify transactions and add inline categories ([69e7f70](https://github.com/gdsantana/marvin-project/commit/69e7f70290976013f35d03a45a6c2f138d2837e2))
* update finance dashboard and transaction screens ([db2fbf3](https://github.com/gdsantana/marvin-project/commit/db2fbf31753d946b1a89bba9077c0f764e2326bb))
* update license information and add LICENSE file ([a8bf373](https://github.com/gdsantana/marvin-project/commit/a8bf3736da9c69f997ec7f7a3b62696a55669571))
* **web:** centraliza cadastros na aba de configurações ([6ad8d50](https://github.com/gdsantana/marvin-project/commit/6ad8d50e6f858afba2b0e405ed6825f14abbd7f6))


### Bug Fixes

* centralize financial rules and restrict the platform to BRL ([5419549](https://github.com/gdsantana/marvin-project/commit/54195493ba0d1e768c5b2fcbb708c52b308953e6))
* **db:** separa runtime de migrations ([3f60d24](https://github.com/gdsantana/marvin-project/commit/3f60d24d111f5e1b7f38c6f0dc981314e5d05543)), closes [#7](https://github.com/gdsantana/marvin-project/issues/7)
* protect Docker build context and isolate test databases ([016dba7](https://github.com/gdsantana/marvin-project/commit/016dba745e5d38f587760bffb1abb692f6e15f78))


### Miscellaneous Chores

* define primeira release ([39cf039](https://github.com/gdsantana/marvin-project/commit/39cf0397bd9e90f7d9353b1466a7ef10dd1e793d))
* define primeira release ([a556f56](https://github.com/gdsantana/marvin-project/commit/a556f56ce39ea8568e808a3cf3d77e15f4d8ade3))
