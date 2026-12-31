# Auditoria dos requisitos do MVP

## Correções nos espaços financeiros — 31/12/2026

Revisão do [ADR 0027](adr/0027-financial-spaces.md) depois de reunir a branch com a `main`, em PostgreSQL 17.11 descartável, com Node 26. Nenhuma base real foi acessada e não houve deploy.

| Verificação | Resultado |
|---|---|
| `pnpm typecheck`, `pnpm lint`, `pnpm build` e build da demo | Passaram |
| `pnpm test` com `DATABASE_URL_TEST` | 329 testes passaram, sem falhas nem skips: domínio 72, MCP 9, DB 66, Web 182 |
| `pnpm perf:check` | 84 medidas dentro dos limites, sem alterar `performance-budgets.json` |
| Web compilada, duas pessoas e 1.200 requisições em paralelo | Nenhum dado de outro espaço e nenhum erro 500 |
| Gravações simultâneas em banco quase vazio | 5.400 gravações, com até dez simultâneas, sem falhas. Antes, até 17% falhavam por conflito |
| Navegador em 1280 px e 390 px | Abas independentes após recarregar; aviso e bloqueio quando a lista de espaços falha; sem rolagem horizontal |
| `db:provision-user` e `db:provision-owner` em terminal | Criar, desativar, transferir e redefinir senha passaram |

Não verificados: restauração de backup, build das imagens Docker, `update-homelab.sh`, credenciais reais da Pluggy e migration sobre uma cópia da base do homelab.

## Revisão da suíte de testes — 27/12/2026

A suíte passou de 219 para 265 testes, todos aprovados e sem skips em PostgreSQL 17.11 descartável. A cobertura mede as linhas executadas; a eficácia mede quantos de 2.345 defeitos injetados no código (condições invertidas, chamadas removidas, limites trocados) fazem algum teste falhar. A lista de defeitos foi a mesma antes e depois. As duas medições usaram ferramentas temporárias, fora do repositório.

| Área | Testes | Cobertura de linhas | Defeitos detectados |
|---|---|---|---|
| Domínio | 50 → 65 | 98,2% → 99,4% | 534 → 729 de 900 |
| MCP | 5 → 9 | 92,5% → 93,4% | 128 → 146 de 172 |
| Servidor e API web | 136 → 132 (com a interface) | 72,1% → 95,7% | 253 → 345 de 460 |
| Interface web | na linha acima | 40,6% → 40,7% | 188 → 199 de 440 |
| Contratos | testados pelos demais | 99,6% → 99,6% | 66 → 75 de 200 |
| Banco | 28 → 59 | 92,4% → 93,0% | 68 → 74 de 173, só nos testes sem PostgreSQL |
| **Total** | **219 → 265** | **64,3% → 68,0%** | **1.237 → 1.568 (52,8% → 66,9%)** |

Nos repositórios PostgreSQL, uma amostra de 55 defeitos ficou praticamente igual (30 → 31): ali os cenários grandes foram divididos e nomeados, sem ganho de detecção. `pnpm typecheck`, `pnpm lint`, `pnpm build`, `bash scripts/test-postgres.sh` e os nove testes do MCP compilado passaram. `pnpm perf:check`, o E2E em navegador e o build das imagens Docker não foram executados.

## Espaços financeiros — 25/12/2026

Implementação do [ADR 0027](adr/0027-financial-spaces.md) verificada em PostgreSQL 17.12 descartável, com Node 24. Nenhuma base real foi acessada e não houve deploy.

| Verificação | Resultado |
|---|---|
| `pnpm typecheck`, `pnpm lint`, `pnpm build` e build da demo | Passaram |
| `pnpm test` com `DATABASE_URL_TEST` | 196 testes passaram, sem falhas nem skips: domínio 46, MCP 5, DB 30, Web 115 |
| `scripts/validate-recovery.sh` | Dump, restauração, saldos, policies e replay idempotente passaram |
| `scripts/validate-integration.ts`, dev e `--production` | As verificações de espaços passaram. O script termina com duas falhas descritas abaixo |
| Navegador em 1280 px e 390 px | Criar espaço, convidar, aceitar, trocar, promover e remover passaram, sem rolagem horizontal |

As duas falhas do script de integração, sobre pagamento parcial e fatura encerrada, também ocorrem no código anterior a esta mudança. O cenário usa datas fixas de novembro de 2026: a fatura já venceu e aparece como `overdue`.

Não verificados: build das imagens Docker, `update-homelab.sh`, credenciais reais da Pluggy e migration sobre uma cópia da base do homelab.

## Inicialização do MCP compilado — 15/12/2026

Com Node 24.22.0, os quatro testes compilados da `v0.8.0` passaram. Na `v0.9.0`, o Node não encontrou `financial-cycle.js` e, na `v0.10.0`, não encontrou `primitives.js`. O pacote `@finance/contracts` exporta diretamente `src/index.ts`, então suas referências internas precisam apontar para os arquivos `.ts` presentes na imagem. O carregador `tsx` dos testes de desenvolvimento resolvia as referências `.js` e ocultava o erro.

O Dockerfile do MCP executa a mesma verificação de módulos que pode ser repetida na raiz do repositório após instalar as dependências:

```bash
pnpm --filter @finance/mcp build
NODE_ENV=production node --test apps/mcp/dist/*.test.js
```

Após a correção, os cinco testes passaram em uma instalação limpa com o lockfile congelado. O comando da imagem, `node apps/mcp/dist/index.js`, respondeu HTTP 200 em `/healthz`, recusou acessos sem token e completou o `initialize` autenticado com e sem Pluggy. Os testes usaram credenciais fictícias. `pnpm typecheck`, `pnpm lint` e `pnpm build` passaram. O daemon Docker local estava indisponível, portanto esta verificação não cobre a execução do container no homelab.

## Separação PostgreSQL de runtime e migrations — 07/11/2026

Implementação do [ADR 0012](adr/0012-database-runtime-and-migration-roles.md), com provisionamento técnico separado do login da plataforma. Nenhuma role, grant, senha ou migration foi aplicada em banco real do homelab.

| Verificação atual | Resultado |
|---|---|
| Testes focados de roles | Criação em base vazia, duas execuções de migrations, login/SCRAM, finanças com runtime, recusa de DDL/TRUNCATE/escalada/update de senha e adoção explícita de ownership passaram |
| `pnpm -r --if-present test` — corpo do script raiz `pnpm test` | 85 passaram, zero falhas/skips: domínio 21, MCP 4, DB 22, Web 38; PostgreSQL 17.11 descartável |
| `pnpm -r typecheck` e `eslint apps packages --max-warnings=0` | Passaram em todos os workspaces |
| `pnpm -r build` | Passou, incluindo Next.js e artefato MCP |
| Compose renderizado com `.env.example`, `.env.ops.example` e profile `ops` | Credencial runtime somente na Web; migration/admin somente nos respectivos jobs; MCP sem URL/rede DB; PostgreSQL sem porta publicada |
| `scripts/validate-recovery.sh` | Dois clusters descartáveis: migration, dump/restore sem ACL antiga, reaplicação de ownership/grants, integridade/saldos e replay como runtime passaram |
| `scripts/validate-integration.ts` em modo development | PostgreSQL próprio, provisionamento das roles, migrations, login, API Web e ferramentas MCP passaram; Web conectada como `marvin_app`, sem credencial administrativa; MCP sem URL DB |
| Documentação e scripts shell | Links/âncoras, `bash -n` e `git diff --check` passaram |

Execução offline em cópias descartáveis dentro de `bwrap --unshare-all`, com rede isolada/loopback próprio, ambiente iniciado vazio, raiz/toolchain/dependências somente leitura e escrita somente em tmpfs limitado. Binários PostgreSQL vieram da imagem 17.11 já existente localmente, extraída sem iniciar container ou usar banco/daemon compartilhado para executar testes. Senhas e dados foram fictícios; nenhum download de dependência ocorreu.

Limites usuais: 180 s de parede, 120 s CPU por processo, 8 GiB de espaço de endereçamento, heap Node 512 MiB, até 256 processos e tmpfs 1 GiB. Build/E2E usaram afinidade de duas CPUs, espaço de endereçamento 16 GiB, heap 1 GiB, até 512 processos e tmpfs 2 GiB. As primeiras tentativas revelaram ajustes do ambiente ICU e do ownership da sequência serial. O restore inicialmente falhou por ACL referindo role ausente; o roteiro foi corrigido para `--no-acl` e aplicação explícita da política na base restaurada, e o ensaio final passou.

Avisos: pnpm tentou sincronizar o diretório de módulos movido e encontrou mount somente leitura; prosseguiu com as dependências locais existentes. Permanecem avisos anteriores de pg 8 e plugin ESLint do Next; não houve desativação de checks. Não foram feitos build Docker, E2E em modo production ou validação LAN/VPN/NPM/Discord nesta rodada. O E2E dev e o build passaram separadamente. A confirmação humana de escritas do Hermes e o candidato NV-01 continuam fora desta implementação.

## Segurança das comunicações — issue #7, 07/11/2026

A [auditoria de segurança](security-audit.md) registra a revisão de `a8bf373`, modelo de ameaças, caminhos Discord/Hermes → MCP → Web → DB e recomendações. Entrega somente documental; sem acesso ao homelab ou banco persistente.

Esclarecimento posterior do proprietário incorporado ao modelo: Web somente na LAN/VPN, Hermes no homelab acessando MCP pela LAN e Discord como única entrada externa indireta para o agente; nenhum desses serviços é publicado diretamente na internet. É uma premissa declarada, sem nova inspeção de rede ou reexecução dos testes abaixo. As evidências externas retidas descrevem a rodada original, anterior a esse esclarecimento.

- Testes focados em sandbox offline: MCP 4 e Web 15 passaram, sem falhas/skips.
- `pnpm test`: 70 passaram, zero falhas e nove integrações com PostgreSQL puladas; não equivale ao gate com zero skips.
- `pnpm typecheck` e `pnpm lint`: passaram com dependências locais somente leitura. O sandbox precisou de correção do caminho `/bin/sh`; pnpm avisou sobre sincronização de dependências bloqueada pelo mount.
- `pnpm build`: contratos, domínio, DB e MCP passaram; Web não concluiu no sandbox limitado, com falha de worker e, no ensaio final, `JavaScript heap out of memory`. Build completo não aprovado nesta rodada.
- Validadores estruturais: um registro `needs_validation`, zero vulnerabilidades confirmadas; ledger com sete unidades revisadas, uma com candidato, uma adiada e uma fora do escopo.

Não foram repetidos integrações DB, E2E completo, build Docker ou restauração. O candidato sobre recuperação de sessões revogadas precisa de fixture PostgreSQL e observação do runbook efetivo. A crítica independente adiou a revisão das políticas de ignore específicas dos Dockerfiles; revisão raiz não comprova exclusão efetiva desses builds. Evidências históricas abaixo não substituem essas pendências.

## Verificação atual — correções de 31/10/2026

Entrega vinculada aos achados em [platform-fixes-2026-10-31.md](platform-fixes-2026-10-31.md) e às decisões do [ADR 0010](adr/0010-platform-consistency-and-brl.md). Dados e credenciais de teste foram fictícios; nenhum banco persistente do usuário foi acessado.

| Verificação | Resultado |
|---|---|
| `pnpm typecheck` e `pnpm lint` | Aprovados em todos os workspaces |
| `bash scripts/test-postgres.sh` | 65 testes aprovados, zero falhas/skips: domínio 21, MCP 4, DB 11, web 29; PostgreSQL 17.11 Docker descartável |
| Migration 0002 | Aplicação em schema vazio/upgrade com BRL; preflight com EUR recusa sem alterar dados |
| Snapshot concorrente | Resumo conserva receita/saldo anteriores enquanto outra transação confirma receita; próxima leitura contém ambos atualizados |
| `pnpm build` | Aprovado; Next e artefato MCP emitidos |
| E2E dev | Aprovado com PostgreSQL real, migrations, HTTP e MCP |
| E2E produção | Aprovado com PostgreSQL real e servidores compilados |
| Docker web e MCP | Builds aprovados; inspeção de 20 camadas web e 17 MCP sem caminhos `.env*` ou `.git` |
| Chromium `validate-visual.ts --audit` | 12 telas em 390×844 e 1440×900, sem rolagem horizontal/erros de página; períodos, cancelamentos e navegação testados |

Comandos E2E: `pnpm --filter @finance/web exec node --import tsx ../../scripts/validate-integration.ts`, acrescentando `--production` depois do build. O harness provisiona PostgreSQL Docker quando o runtime local não está disponível e encerra os recursos próprios.

Roteiro visual: `VISUAL_ISOLATED=1 PLAYWRIGHT_MODULE=<playwright externo>/package.json CHROMIUM_EXECUTABLE=/usr/bin/chromium VISUAL_BASE_URL=http://127.0.0.1:32991 pnpm --filter @finance/web exec node --import tsx ../../scripts/validate-visual.ts --audit`. As APIs são interceptadas com fixtures e o servidor usa conexão fictícia. Capturas finais em `/tmp/marvin-visual-d2yAM7`; as telas de lançamentos mobile e visão geral desktop foram inspecionadas, identificando e corrigindo a compressão de valores por descrições extensas. O roteiro histórico sem `--audit` usa seletores antigos e não foi aprovado nesta entrega.

Limites: migration não aplicada em banco persistente; deploy e restore no homelab não realizados. O teste local de recovery não foi repetido nesta rodada. Timeouts da revisão automática interromperam tentativas de iniciar comandos de validação/rebuild; as repetições autorizadas concluíram o gate e a imagem final. O aviso de depreciação do pg 8 não impede o gate.

Imagens locais: `marvin-audit-web:local` ID `sha256:f7d0285cb22fe1ae50b17c92dc8c2d134f7b63a27de7484d507fbc104e2ce908`; `marvin-audit-mcp:local` ID `sha256:245cb3d37c4b8411b05b8a486b175e987ca3bd10619fa416690ff3d9dec5a840`. A imagem web foi reconstruída após a última correção de calendário; o hash SHA-256 de `packages/domain/src/index.ts` dentro dela correspondeu ao checkout: `0aa7210bfd94ad13cbad0cbb2982cb43c5fbc0b9c7d6c82a7517316a06c146a8`. A inspeção final percorreu nomes de membros em todas as camadas, sem ler conteúdo de ambientes. Marcadores fictícios root/nested foram removidos.

O primeiro build parcial revelou `.env.local` por causa dos ignores específicos antigos. Ele foi cancelado; cache intermediário local pode conservar o arquivo. As imagens finais não o contêm. Não foi executado prune global porque os registros desse cache não puderam ser isolados com segurança.

## Histórico de verificações anteriores

**Snapshot:** 2026-10-26. Validação executada em PostgreSQL 18.6 descartável; nenhum dado real foi usado. O gate local de dev e produção passou. Docker build e deploy não foram feitos.

## Estado do gate

- `pnpm install --frozen-lockfile`: passou; lockfile permaneceu inalterado.
- `pnpm typecheck`: passou após o ajuste textual em `workspace.tsx`.
- `pnpm lint`: passou.
- `bash scripts/test-postgres.sh`: 34 testes passaram, zero falhas e zero skips (MCP 4, domínio 11, DB 1, web 18), incluindo a regressão HTTP/PostgreSQL da compra em fatura paga.
- `npm_config_workspace_concurrency=1 pnpm build`: passou serialmente; Next.js 15.5.28 compilou e MCP gerou `apps/mcp/dist/index.js`. Aviso não bloqueante de plugin Next ausente na configuração ESLint.
- `bash scripts/validate-recovery.sh`: passou migrations, dump/restore entre clusters descartáveis, integridade agregada, saldos e replay idempotente.
- `docker compose --env-file .env.example -f infra/compose.yml config -q`: passou. Docker build não foi executado: acesso ao socket `/var/run/docker.sock` retornou `permission denied`.
- E2E dev completo passou com PostgreSQL 18.6, migration, web e MCP. O caso de compra em ciclo já pago exige `409 CONFLICT` e confirma que saldo e fatura permanecem intactos. Os cenários posteriores de `postedOn`, reembolso e compra 1x usam um segundo cartão com ciclo aberto; não alteram as datas nem os asserts financeiros.
- E2E de produção passou depois do rebuild serial; `next start` e `apps/mcp/dist/index.js` executaram com PostgreSQL real, e o harness encerrou com exit code 0. A verificação direta do MCP compilado também passou em Node 24.22.0 com health 200, initialize e 26 tools listadas.
- UI: Chromium real validou 6 rotas autenticadas em mobile 390×844 e desktop 1440×900, conteúdo carregado, sem overflow horizontal, skeleton residual, alertas ou erros de console/página. Há 20 screenshots e registro dos fluxos em [docs/ui-validation.md](ui-validation.md). O texto do preview recebeu depois uma substituição aprovada; não foram refeitas capturas.

Os E2E dev e produção passaram. O build MCP agora emite o artefato `dist` necessário pelo comando `start`. O único limite operacional deste gate é a impossibilidade de acessar o Docker socket; portanto não há evidência de Docker build ou deploy no homelab.

## Cobertura dos 15 cenários de `docs/data-model.md` §11

| # | Cenário obrigatório | Evidência disponível e limite |
|---:|---|---|
| 1 | Salário de 500000 e relatório mensal | E2E dev cria salário por MCP, confirma replay sem duplicação e valida relatório BRL em `502500`. **Coberto**. |
| 2 | Pix e débito na mesma conta corrente | E2E dev grava Pix e débito na mesma conta corrente; asserts de saldo e total BRL passam. **Coberto**. |
| 3 | Compra de crédito 1x sem alterar corrente | E2E dev valida compra 1x no cartão isolado e saldo da corrente inalterado. **Coberto**. |
| 4 | Compra de 100000 em 3x, datas e soma exata | E2E dev valida `33333 + 33333 + 33334` e vencimentos `2026-11-28`, `2026-12-28`, `2027-01-28`. **Coberto**. |
| 5 | Compra no fechamento, postagem bancária e ciclo correto | E2E dev valida compra em 20/10 com `postedOn` 21/10 na fatura que fecha em 20/11; estorno também segue `postedOn`. **Coberto**. |
| 6 | Pagamento parcial sem despesa nova | E2E dev valida pagamento parcial, duas tentativas concorrentes e quitação cumulativa de `33333`; domínio/DB também passam. **Coberto**. |
| 7 | Cashback em conta sem item de fatura | E2E dev confirma receita única e entrada positiva na conta corrente, sem item de fatura. **Coberto**. |
| 8 | Cashback no cartão com linha negativa | E2E dev confirma linha negativa `-500` na fatura indicada. **Coberto**. |
| 9 | Reembolso reduz categoria original, inclusive após revisão | E2E dev faz revisão, preview sem escrita e estorno por MCP; valida categoria efetiva e crédito na fatura de novembro. **Coberto**. |
| 10 | Transferência própria não muda receita/despesa ou patrimônio | E2E dev valida saldo agregado e relatório BRL (`502500` receita, `119000` despesa, saldo assinado total `383500`). **Coberto**. |
| 11 | Replay MCP idempotente sem duplicação | E2E dev repete salário e operações de previsão MCP; replays retornam o mesmo resultado, e payloads divergentes seguem conflito. **Coberto**. |
| 12 | Pagamentos concorrentes não excedem a fatura | E2E dev e teste PostgreSQL verificam concorrência sem exceder saldo/pagamento. **Coberto**. |
| 13 | BRL e EUR não são agregados sem FX | E2E dev valida receita EUR `70000` e totais BRL independentes. **Coberto**. |
| 14 | Alterar fechamento preserva faturas históricas | E2E dev compara itens e datas antes/depois de reconfigurar cartão; também rejeita compra em ciclo pago com `409` sem alterar saldo/fatura. **Coberto**. |
| 15 | Compra dividida em duas categorias sem duplicar total | E2E dev valida duas categorias distintas que somam `100000`, uma única obrigação e parcelas exatas. **Coberto**. |

## Produto presente e limites verificados

- API HTTP e schemas de runtime estão em `packages/contracts` e `apps/web`; o harness dev e produção verifica autenticação, origem/CSRF, bearers, JSON inválido e valores monetários malformados.
- MCP usa HTTP autenticado para consultar e escrever; testes de protocolo incluem chamadas `tools/call` e replay/cancelamento de previsão. Nenhum acesso MCP direto ao DB foi observado.
- Previsões avulsas, revisões, reversões, preview, fechamento de fatura e a rotina de fechamento automático estão implementados no domínio e expostos nas camadas documentadas em [docs/api.md](api.md) e [docs/mcp.md](mcp.md). E2E dev passou pelos cenários financeiros e MCP previstos no harness.
- Migração, constraints, recuperação e restore foram exercitados localmente com clusters PostgreSQL descartáveis. O Compose foi parseado, mas containers não foram construídos ou iniciados devido à negação do socket Docker.
- Não houve deploy no homelab, teste de backup operacional ou publicação. Esses passos não foram parte deste gate.
- Investimentos seguem fora do escopo, conforme [§17 do modelo](data-model.md#17-investimentos--proposta-futura) e [ADR 0001](adr/0001-investment-accounting.md).

## Comandos para reexecução do gate

Execute sem concorrência entre build/servidores Next. Next dev substitui `.next`, então rode E2E dev, depois rebuild e apenas então E2E produção:

```bash
pnpm install --frozen-lockfile
pnpm typecheck
pnpm lint
bash scripts/test-postgres.sh
bash scripts/validate-recovery.sh
docker compose --env-file .env.example -f infra/compose.yml config -q
pnpm --filter @finance/web exec tsx ../../scripts/validate-integration.ts
npm_config_workspace_concurrency=1 pnpm build
pnpm --filter @finance/web exec tsx ../../scripts/validate-integration.ts --production
```

O teste de workspace usa somente o PostgreSQL descartável preparado por `scripts/test-postgres.sh`; ele falha caso algum teste seja reportado como skipped. O harness HTTP cria e encerra seu próprio cluster, web e MCP. Runtime PostgreSQL user-space usado neste ambiente: `/tmp/marvin-pg-runtime/usr/bin` e `/tmp/marvin-pg-runtime/usr/lib`. Após um gate completo, só repita checks se houver novas alterações.

## Login local com usuário e sessões no banco — 2026-11-07

Validação na branch `feat/login-auth`, em worktree isolada:

- `pnpm typecheck`, `pnpm lint` e `pnpm build`: passaram. Build emite avisos de múltiplos lockfiles por causa da worktree aninhada e de integração do plugin ESLint do Next.
- `bash scripts/test-postgres.sh`: 75 testes passaram, zero skips, com PostgreSQL 17.11 descartável, incluindo hash, sessão, reset, expiração, proprietário único e limite concorrente. Um teste adicional de rota de login foi criado depois e passou isoladamente com `pnpm --filter @finance/web exec node --import tsx --test src/server/login-route.test.ts`.
- `pnpm --filter @finance/web exec tsx ../../scripts/validate-integration.ts --production`: passou com banco descartável, migration 0003, provisionamento, web e MCP. Inclui recusa de logout sem CSRF, logout válido e rejeição da cópia do cookie revogado na sessão e API financeira.
- Playwright/Chromium contra build local: campos de usuário/senha, alternância de visibilidade, payload enviado, erro 429 e ausência de overflow em 360, 390, 900 e 1440 px. Capturas sintéticas inspecionadas em mobile e desktop, gravadas em `/tmp/marvin-login-<largura>.png`.
- `git diff --check`: passou.

Não foi aplicada migration nem provisionada conta em banco real do usuário. Não houve deploy. Ativação exige migration 0003 e provisionamento interativo; cookies anteriores deixam de autenticar. UI testada em navegador, sem validação em aparelho físico. Finanças pessoais/compartilhadas permanecem na issue #9.

### Correção do provisionamento no host — 2026-11-07

O provisionamento passou a preferir `DEVELOPMENT_DATABASE_URL` fora de produção, mantendo `DATABASE_URL` como fallback e única opção em produção. Verifica conexão e tabelas antes de pedir senha; erros de configuração, validação e driver têm mensagens específicas sem imprimir credenciais. Dois testes focados, typecheck/build de DB, lint e diff check passaram.

Após a falha relatada pelo mantenedor, `pnpm db:up` publicou a porta local preservando o volume. As migrations pendentes 0002 (constraints BRL) e 0003 (autenticação) foram aplicadas com a conexão local configurada, com sucesso. O comando interativo chegou ao prompt de usuário após verificar o banco e foi interrompido sem criar conta ou informar senha. Nenhum lançamento foi reescrito.

### Correção de 503 no login web — 2026-11-07

Diagnóstico confirmou servidor Next.js da worktree em modo development com `DATABASE_URL` apontando para host `db` não resolvível no host (`EAI_AGAIN`). A conexão `DEVELOPMENT_DATABASE_URL` funcionava, com tabelas de autenticação presentes. Next config passou a selecionar essa conexão apenas fora de produção e quando a URL original usa host `db`, preservando conexões explícitas.

Após recarga automática da configuração pelo servidor dev, `GET /api/auth/session` com token sintético bem formado retornou HTTP 200 e `authenticated=false`, exercitando a consulta real ao banco sem senha real, nova sessão ou tentativa de login. Teste focado cobre desenvolvimento, produção, conexão explícita, URL inválida e ausência de fallback.

### Layout do login e senha com controle integrado — 2026-11-07

- `InputGroup`, `InputGroupInput`, `InputGroupAddon` e `InputGroupButton` adicionados pelo CLI shadcn `base-nova`, preservando `Button` e `Input` existentes. `Textarea` é dependência da composição upstream. Sem alteração de dependências ou lockfile.
- Formulário mobile com espaçamento inicial menor, campos/ação de 48 px e controle de senha integrado de 44 px. Sem autofocus para evitar abertura automática do teclado. Desktop usa duas colunas a partir de 1024 px; tablet mantém formulário em coluna única.
- Typecheck web, lint e diff check passaram. `pnpm build` passou em cópia temporária isolada com instalação offline, sem substituir o `.next` do servidor de desenvolvimento em uso.
- Playwright/Chromium: 320, 390, 520, 768, 1024 e 1440 px; sem overflow horizontal. Verificados campos, tamanho do alvo, fonte de input de 16 px, Tab entre usuário/senha/controle, alternância por Space, valor preservado e payload/erro 429 com API interceptada. Nenhuma credencial real enviada. Capturas `/tmp/marvin-login-layout-<largura>.png`, inspecionadas em mobile e desktop.
- Sem validação em aparelho físico; teclado virtual e safe areas reais permanecem fora desta verificação.

### Gate final para pull request — 2026-11-07

`pnpm typecheck`, `pnpm lint`, `git diff --check` e `bash scripts/test-postgres.sh` passaram no estado final: 79 testes, zero falhas e zero skips. A build completa foi repetida em cópia temporária isolada e passou. Remoção do cadeado e correção do foco foram verificadas em Chromium a 390 e 1440 px: apenas contorno externo arredondado, sem outline no input interno, com navegação por teclado preservada.

## Ajuste manual de fatura — 2026-11-13

Validação local na branch `feat/ajuste-de-fatura`:

- `PNPM_CONFIG_VERIFY_DEPS_BEFORE_RUN=false pnpm typecheck`: passou.
- `PNPM_CONFIG_VERIFY_DEPS_BEFORE_RUN=false pnpm lint`: passou.
- `PNPM_CONFIG_VERIFY_DEPS_BEFORE_RUN=false pnpm build`: passou.
- `PNPM_CONFIG_VERIFY_DEPS_BEFORE_RUN=false bash scripts/test-postgres.sh`: 87 testes passaram, zero skips, em PostgreSQL descartável.
- `git diff --check`: passou.

Cobertura nova: categoria por migration e replay; preview sem escrita; despesa
por categoria no mês informado; valor positivo e data de abertura; categoria
arquivada; fatura fechada; API com repetição concorrente e chave divergente;
criação de ciclo quando não há fatura; encaminhamento HTTP autenticado pelo MCP.

Não houve migration em banco real nem validação visual em viewport mobile ou
desktop. O build mantém o aviso existente sobre o plugin Next.js no ESLint.
Dívida já incluída no saldo inicial não é redistribuída por este fluxo; exige
confirmação explícita de que a diferença ainda não foi registrada.

## 2026-11-14 — Correção de saldo inicial

Implementação do ADR 0015 validada com `pnpm typecheck`, `pnpm lint`,
`pnpm build` e `bash scripts/test-postgres.sh`: 92 testes passaram, zero falhas e
zero skips no cluster PostgreSQL descartável. Cobertura inclui sinal da dívida,
limite disponível, replay, payload divergente, valor anterior desatualizado,
concorrência real, grants de coluna, validação HTTP e encaminhamento MCP.
Build reportou o aviso já existente de configuração do plugin ESLint do Next.js.
Não houve alteração de dados reais nem deploy. A UI reutiliza o formulário
responsivo existente; verificação visual em navegador mobile/desktop não realizada.

## 2026-12-25 — Desempenho do painel e do MCP

Mudança do [ADR 0023](adr/0023-bulk-reads-and-combined-endpoints.md). A base é a `main` com os PRs #74, #71 e #75, para comparar só o efeito desta etapa.

Método: `scripts/benchmark-performance.mts`, build de produção, PostgreSQL 17 local, Chrome headless e 24 meses fictícios (1.737 lançamentos e 62 faturas). Mediana de 15 amostras após aquecimento, com as duas versões medidas em sequência na mesma máquina. Rede e disco do homelab não entram na conta.

- **Visível:** do início da navegação até o conteúdo substituir os esqueletos, nunca antes da primeira pintura.
- **Pronta:** visível, interativa, com todos os gráficos desenhados e sem requisição pendente.
- **KB:** HTML mais respostas da API, sem compressão.

| Tela | Visível (ms) | Pronta (ms) | Chamadas | KB | SQL |
| --- | --- | --- | --- | --- | --- |
| Início | 1.719 → 90 | 1.719 → 212 | 20 → 1 | 2.807 → 150 | 18.097 → 35 |
| Transações | 270 → 108 | 426 → 202 | 13 → 0 | 154 → 543 | 1.210 → 20 |
| Contas | 1.540 → 84 | 1.540 → 124 | 13 → 0 | 2.781 → 96 | 18.034 → 14 |
| Faturas | 1.479 → 76 | 1.479 → 126 | 13 → 0 | 2.785 → 112 | 18.034 → 14 |
| Investimentos | 56 → 96 | 1.492 → 190 | 21 → 1 | 2.791 → 133 | 18.106 → 49 |
| Relatórios | 1.835 → 112 | 1.835 → 283 | 29 → 0 | 2.844 → 184 | 18.220 → 52 |
| Soma | 6.898 → 566 | 8.490 → 1.137 | 109 → 2 | 14.161 → 1.217 | 91.701 → 184 |

Limites medidos à parte: uma página vazia leva 28 ms no mesmo medidor, e a soma das telas prontas com gráficos de custo zero foi de 977 ms.

Em Investimentos, o "visível" da base mede uma tela ainda sem dados e sem esqueletos. Em Transações, o HTML traz a lista pronta. Numa medição anterior do tráfego comprimido, essa tela caiu de 243 para 41 KB.

| Análise pelo MCP | Tempo (ms) | Chamadas | KB | SQL |
| --- | --- | --- | --- | --- |
| Antes, oito ferramentas | 121 | 8 | 113 | 620 |
| As mesmas oito ferramentas | 44 | 8 | 113 | 56 |
| `get_financial_overview` | 9 | 1 | 11 | 17 |
| `get_financial_overview` com lançamentos | 11 | 1 | 31 | 23 |

A visão geral não traz itens de fatura, e só traz lançamentos quando pedidos. `tools/list` caiu de 103 para 67 KB.

Verificação:

- `pnpm typecheck`, `lint`, `build` e `build:demo` passaram.
- `pnpm test` com PostgreSQL 17 descartável: 213 testes aprovados, nenhum ignorado.
- 1.221 respostas das rotas existentes comparadas com a versão anterior em duas bases fictícias: nenhuma diferença de valor. Em 168, só a ordem das categorias mudou.
- `validate-integration.ts --production`: aprovado. `validate-demo.mjs`: aprovado em todas as execuções (16, e mais 8 após a revisão) com um servidor estático em Node. O `http.server` do Python derruba conexões em paralelo e fez o roteiro falhar em 3 de 8 execuções.
- `validate-visual.ts`: três execuções completas aprovadas. Uma anterior falhou em `390-dark-P3-preview-retry`, sem se repetir. `validate-route-transitions.cjs` e `validate-new-transaction.cjs`: aprovados.
- `validate-loading-layout.cjs` e `validate-inline-category.cjs` falham com o mesmo resultado na base.
- Em 390 e 1440 px, com banco real descartável: entrada, saída e nova entrada com dados atuais, link com período, atualização por SSE, reembolso, ausência de erro de hidratação e de rolagem horizontal.
- Após a revisão de código, com a Web em UTC e o navegador em São Paulo: lançamento com revisão sem erro de hidratação; gravação entre a leitura da página e a conexão do SSE aparece na tela; com um banco que aceita a conexão e não responde, a página abre em 1,6 s e a sessão retorna erro em 5 s.

Verificação dos limites de [performance.md](performance.md), com PostgreSQL 17.10 local fora do Docker:

- Quatro gravações seguidas da referência foram idênticas nas 84 medidas, e o `check` passou nas duas execuções com o código atual.
- A versão anterior à melhoria é reprovada em chamadas, SQL e JavaScript de todas as telas. Uma regressão isolada, com a carga inicial desligada, também é reprovada: de 3 a 11 chamadas por tela.
- Nova medição de tempo: 6.996 → 560 ms até ver os dados (12,5x), 8.576 → 1.162 ms até a tela ficar pronta (7,4x) e 122,5 → 11,0 ms na análise pelo MCP com lançamentos (11,1x).
- `infra/compose.performance.yml` ainda não foi executado: não havia um motor Docker na máquina.

Não houve teste em aparelho físico, no homelab nem com dados reais.
