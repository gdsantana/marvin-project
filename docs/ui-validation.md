# Validação visual da interface

## Execução de 2026-10-26

- Ambiente isolado: PostgreSQL 18.6 iniciado em `/tmp/marvin-visual-pg`; migration aplicada com sucesso. O banco contém apenas schema vazio; nenhuma escrita financeira foi feita.
- Web dev iniciou em `http://localhost:3000`; `GET /api/health` respondeu `200` com `{"ok":true,"data":{"status":"ok"}}`.
- O preview colaborativo navegou para a aplicação e chegou a `/login`. Duas capturas (`preview_snapshot`) expiraram. O inventário do navegador alternativo também retornou sem browsers disponíveis.
- **Resultado visual: inconclusivo.** Não houve inspeção de screenshot nem validação de viewport mobile ou desktop. Não afirmar aprovação visual até repetir esta validação com captura funcional e dados sintéticos.

O banco e o servidor desta execução eram processos temporários criados para a validação e foram encerrados ao final da tarefa. A integração ponta a ponta com fixtures e operações financeiras é uma etapa separada, descrita em [integration-validation.md](integration-validation.md).

## Revalidação visual com Chromium — 2026-10-26

A tentativa anterior permanece registrada acima como inconclusiva. Nesta rodada, o app foi iniciado em Next dev na porta 3018 e ligado a um PostgreSQL 18.6 descartável em `/tmp/marvin-ui-validation`. A migration foi aplicada e a interface recebeu fixtures criadas pela API do domínio: três contas/cartão, receitas e despesas, uma despesa dividida entre duas categorias, transferência própria, compra em três parcelas, pagamento parcial e previsões realizada/pendente. As credenciais e os dados foram efêmeros; nenhum dado financeiro real foi usado.

### Navegador e evidência

O preview T3 chegou a `/login`, mas duas tentativas de captura falharam com a mesma mensagem bruta: `Preview snapshot failed: Preview automation snapshot timed out after 15000ms.` O inventário CUA retornou `{"apps":[],"browsers":[]}`. Como alternativa autorizada, usei `/usr/bin/chromium` (155.0.8059.84) e Playwright 1.64.1 instalado somente em `/tmp/marvin-ui-validation/pw`; nenhuma dependência do monorepo foi alterada. O badge de desenvolvimento do Next foi ocultado apenas no contexto de screenshot para não cobrir a navegação móvel. Capturas são PNGs do app real; as imagens foram inspecionadas.

O primeiro script exploratório também encontrou seletores Playwright ambíguos para os dois campos “Valor (R$)” e para o campo “Conta”; os locators foram refinados para o placeholder e `select[name="accountId"]`. Isso era ambiguidade do script de inspeção, não erro da aplicação. A execução final registrou zero erros de console e zero exceções de página.

### Telas autenticadas

Cada rota foi aguardada até renderizar um valor/nome sintético específico e deixar os indicadores de carregamento. Todas as capturas foram feitas em viewport de 390 × 844 e 1440 × 900 px. Nas 12 combinações, `scrollWidth` igualou a largura do viewport; nenhuma exibiu skeleton residual, alerta ou rolagem horizontal.

| Rota | Mobile | Desktop |
|---|---|---|
| Visão geral (saldo BRL 9.490,81; resumo e faturas) | [PNG](screenshots/00-overview-mobile.png) | [PNG](screenshots/00-overview-desktop.png) |
| Contas | [PNG](screenshots/01-accounts-mobile.png) | [PNG](screenshots/01-accounts-desktop.png) |
| Cartões | [PNG](screenshots/02-cards-mobile.png) | [PNG](screenshots/02-cards-desktop.png) |
| Lançamentos | [PNG](screenshots/03-entries-mobile.png) | [PNG](screenshots/03-entries-desktop.png) |
| Faturas | [PNG](screenshots/04-statements-mobile.png) | [PNG](screenshots/04-statements-desktop.png) |
| Relatórios | [PNG](screenshots/05-reports-mobile.png) | [PNG](screenshots/05-reports-desktop.png) |

Também capturei login em [mobile](screenshots/00-login-mobile.png) e [desktop](screenshots/00-login-desktop.png). Na navegação móvel, “Faturas” está presente; o botão “Sair” tem nome acessível. O atalho “Novo” cabe no cabeçalho de 390 px.

### Formulários e interação

- Despesa e divisão de categorias: [topo do formulário](screenshots/06-expense-form-mobile.png) e [fim do formulário](screenshots/07-expense-form-mobile-bottom.png). A categoria ocupa a largura do celular e “Sem categoria” aparece inteiro.
- Preview da despesa com duas categorias: [resultado](screenshots/08-expense-preview-mobile.png). A API de preview respondeu 200; a tela informou que nada foi salvo. Não confirmei a gravação.
- Correção com revisão de categorias: [formulário](screenshots/09-correction-split-mobile.png). Reversão com opção de lançamento substituto: [formulário](screenshots/10-reversal-form-mobile.png). Realização de previsão: [formulário](screenshots/11-realize-forecast-mobile.png).
- O diálogo móvel mede 776 px de altura e rola internamente (conteúdo de 1.402 px na despesa e 1.496 px na reversão). Escape fecha o diálogo e restaura o foco ao seletor que o abriu; Shift+Tab mantém o foco dentro dele.
- Campos monetários aceitam texto decimal, datas usam `type=date`, e conta, forma de pagamento e status usam seletores nativos. Os valores do preview ficaram legíveis.

### Ajustes visuais feitos

Em `apps/web/src/components/workspace.tsx`, traduções de tipos de lançamento e estados da fatura agora aparecem em pt-BR; a capitalização automática que alterava o texto foi removida. Retirei as menções à API e ao domínio das instruções visíveis, troquei o texto por ajuda em linguagem de produto, dei largura total ao seletor de categoria em mobile e encurtei a opção do cabeçalho para “Novo”. Não alterei contratos nem regras financeiras.

Health consultado durante a execução: HTTP 200. Não executei build, typecheck ou testes nesta rodada; o gate coordenado os executará depois do encerramento deste servidor. O Next dev e o PostgreSQL descartável são processos próprios desta validação e serão encerrados antes de liberar o gate.

Após a aprovação das capturas, o texto auxiliar do preview foi refinado para “Confira os dados antes de confirmar. Nenhum dado foi salvo ainda.” As evidências de fluxo permanecem válidas; a captura não foi refeita para essa alteração apenas textual.

## Refatoração visual — 2026-10-26

A entrega aplica tema escuro, tokens semânticos e componentes shadcn `base-nova` com Base UI às seis áreas, login e operações existentes. Geist e JetBrains Mono são servidas localmente. Elementos do Figma sem suporte implementado foram omitidos, incluindo séries mensais, distribuição por categorias indisponível, metas, sincronização e análises por IA. O tema claro não foi implementado; os componentes consomem papéis semânticos que permitem sua inclusão futura.

### Ambiente e comandos

O roteiro `scripts/validate-visual.ts` usa exclusivamente respostas HTTP interceptadas e dados sintéticos, inclusive valores acima da precisão inteira de JavaScript e moedas separadas. Não há gravação no banco pessoal. O servidor visual foi iniciado com `DATABASE_URL` explicitamente apontando para uma porta local sem PostgreSQL; falhas esperadas do scheduler nesse ambiente não correspondem a operações em dados reais.

Comandos executados nesta entrega:

- `pnpm typecheck` e `pnpm lint`: aprovados em todos os workspaces.
- `pnpm --filter @finance/web typecheck` e `pnpm --filter @finance/web lint`: aprovados novamente após os ajustes finais de carregamento de cartões.
- `bash scripts/test-postgres.sh`: 35 testes aprovados, zero skips, em PostgreSQL descartável. Cobertura inclui receita, despesa, transferência, crédito, parcelamento, pagamento parcial, correção, reversão e idempotência.
- `pnpm --filter @finance/web build`: aprovado. A revisão final também compilou uma cópia temporária isolada dos mesmos arquivos web; o servidor de desenvolvimento existente foi preservado.
- `pnpm --filter @finance/web exec tsx ../../scripts/validate-integration.ts --production`: aprovado, com PostgreSQL real descartável, migration, API web e MCP.
- `scripts/validate-visual.ts --self-check`: aprovado; lint explícito do roteiro aprovado.

Reprodução da validação de navegador, com servidor isolado já iniciado e dependência Playwright externa disponível:

```bash
VISUAL_ISOLATED=1 \
PLAYWRIGHT_MODULE=/caminho/node_modules/playwright/package.json \
CHROMIUM_EXECUTABLE=/usr/bin/chromium \
VISUAL_BASE_URL=http://127.0.0.1:3026 \
pnpm --filter @finance/web exec tsx ../../scripts/validate-visual.ts
```

Não executar `next dev` e `next build` sobre o mesmo diretório `.next`. Houve uma tentativa afetada por concorrência de artefatos: as falhas de recursos estáticos foram descartadas e a rodada final foi executada em cópia temporária isolada. Não foi necessário alterar a configuração de implantação.

### O que foi verificado

- Tema escuro sob preferências clara e escura do navegador; tokens obrigatórios presentes, sem seletor de tema.
- Seis rotas autenticadas e login em 390 × 844 e 1440 × 900; navegação por teclado, ausência de rolagem horizontal da página e nomes acessíveis dos controles.
- Treze operações pelo seletor e quatro diálogos contextuais: correção, reversão, realização e cancelamento de previsão. Verificações de contenção, foco inicial, Tab, Shift+Tab, Escape, retorno de foco e movimento reduzido. O roteiro aguarda a atualização assíncrona de foco da primitiva antes das assertivas.
- Respostas de relatório fora de ordem, ausência de dados, falha recuperável e nova tentativa, sem apresentar erro como zero.
- Prévia invalidada após edição; falha de conexão na escrita seguida de repetição com a mesma chave idempotente, corpo e token CSRF.
- Configurações de dois cartões respondendo fora de ordem; resposta do cartão anterior não sobrescreve o selecionado, e salvar fica bloqueado enquanto a configuração carrega. O seletor de novos registros aguarda as referências iniciais para evitar formulário sem seleção.
- Moedas e valores exatos, transferências próprias e pagamentos de fatura identificados conforme dados existentes; ausência de conteúdo financeiro fictício e controles sem suporte.

O bloco responsável por montar e enviar operações financeiras foi comparado com o código anterior à refatoração e permaneceu igual. A apresentação de datas civis foi ajustada para dia/mês/ano, com teste focado sem conversão de fuso. Revisões de código independentes verificaram as correções de consultas, mensagens seguras e quebra de textos longos.

### Contraste e limites

Os pares semânticos opacos finais foram medidos por luminância sRGB; os resultados estão em [visual-reference.md](../specs/refatoracao-visual/visual-reference.md#10-tokens-efetivamente-adotados). Entre eles: texto/fundo 19,06:1, texto auxiliar/superfície muted 5,81:1, texto/botão principal 11,65:1 e contorno de campo/popover 3,55:1. O vermelho de estado foi clareado para aumentar a margem de contraste.

As capturas foram inspecionadas para hierarquia, legibilidade, responsividade e integridade das superfícies. Diálogos possuem rolagem interna: capturas realizadas após os testes de foco podem mostrar a parte inferior do formulário, sem implicar ausência dos campos superiores.

Não houve teste em dispositivo físico nem operação manual com leitor de tela. A árvore de acessibilidade, os nomes dos controles e o foco foram verificados por automação, o que não certifica conformidade integral WCAG 2.2 AA. O build mantém um aviso preexistente sobre ausência do plugin específico do Next.js na configuração ESLint; lint e build concluíram com sucesso. A suíte PostgreSQL emite aviso de depreciação de consultas concorrentes do `pg`, sem falha dos testes.

### Resultado final e evidências

Rodada final em produção isolada: **60 cenários aprovados, zero falhas**, saída 0. A rodada anterior em desenvolvimento aprovou 56 cenários; o cenário adicional de configuração de cartões ampliou a matriz final em quatro combinações. O servidor temporário foi encerrado após a validação; o servidor de desenvolvimento preexistente foi preservado.

Resultados completos: [results.json](screenshots/refatoracao-visual/results.json). Capturas selecionadas do mesmo build, com dados sintéticos:

| Área | Mobile | Desktop |
|---|---|---|
| Login | [PNG](screenshots/refatoracao-visual/390-dark-P1-P4-login.png) | [PNG](screenshots/refatoracao-visual/1440-dark-P1-P4-login.png) |
| Visão geral | [PNG](screenshots/refatoracao-visual/390-dark-P1-P4-overview.png) | [PNG](screenshots/refatoracao-visual/1440-dark-P1-P4-overview.png) |
| Contas | [PNG](screenshots/refatoracao-visual/390-dark-P1-P4-accounts.png) | [PNG](screenshots/refatoracao-visual/1440-dark-P1-P4-accounts.png) |
| Cartões | [PNG](screenshots/refatoracao-visual/390-dark-P1-P4-cards.png) | [PNG](screenshots/refatoracao-visual/1440-dark-P1-P4-cards.png) |
| Lançamentos | [PNG](screenshots/refatoracao-visual/390-dark-P1-P4-entries.png) | [PNG](screenshots/refatoracao-visual/1440-dark-P1-P4-entries.png) |
| Faturas | [PNG](screenshots/refatoracao-visual/390-dark-P1-P4-statements.png) | [PNG](screenshots/refatoracao-visual/1440-dark-P1-P4-statements.png) |
| Relatórios | [PNG](screenshots/refatoracao-visual/390-dark-P1-P4-reports.png) | [PNG](screenshots/refatoracao-visual/1440-dark-P1-P4-reports.png) |

Também foram preservadas capturas de receita, despesa e parcelamento em ambas as larguras, no mesmo diretório. Os números grandes e as descrições extensas nas imagens são casos deliberados de teste, sem dados pessoais.


## Correções de plataforma — 31/10/2026

Roteiro `scripts/validate-visual.ts --audit` aprovado com Chromium real, API interceptada e credenciais fictícias. Foram verificadas seis rotas em 390×844 e 1440×900, filtros de período, visibilidade de cancelamentos, navegação móvel pelo menu Mais e criação de conta sem seletor de moeda. Capturas finais: `/tmp/marvin-visual-d2yAM7`. A inspeção visual corrigiu um caso em que descrição extensa comprimia o valor mobile; não houve rolagem horizontal ou erro JavaScript nos cenários finais.

O modo histórico sem `--audit` contém seletores da navegação anterior; não representa um gate aprovado atual. Evidências globais e limites estão em [verification.md](verification.md). Não foram repetidos contraste integral, leitor de tela ou dispositivo físico.


## Nova transação simplificada — 01/11/2026

Receita e despesa usam campos principais compartilhados; os atalhos de valor e cards de contexto foram removidos. Categoria única recebe o total da despesa sem redigitação; o rateio continua disponível explicitamente. Data de postagem, estabelecimento/pessoa, notas e status ficam em “Mais detalhes”. A prévia substitui visualmente os campos, permite editar e mantém confirmação explícita antes da escrita.

Validação reproduzível com API simulada, Chromium externo e servidor Next.js isolado sem banco pessoal:

```bash
VISUAL_ISOLATED=1 VISUAL_BASE_URL=http://127.0.0.1:3012 PLAYWRIGHT_MODULE=/caminho/node_modules/playwright/package.json CHROMIUM_EXECUTABLE=/usr/bin/chromium node scripts/validate-new-transaction.cjs
```

Aprovado em 320×900, 390×900 e 1440×900: preservação de valor, descrição, conta, data e notas ao alternar receita/despesa; detalhes recolhidos; categoria única e rateio com centavos exatos; revisão sem escrita; edição e nova prévia; falha simulada seguida de retry com mesmo payload e chave de idempotência; ausência de contas; ausência de overflow horizontal e erros JavaScript. Capturas sintéticas em `/tmp/marvin-new-transaction-NVAcxm`, com inspeção visual das versões mobile e desktop.

Testes unitários em `transaction-form-data.test.ts` cobrem categoria única, ausência de categoria, valores grandes, entradas inválidas e rateio. A suíte web passou com 31 testes aprovados e uma integração PostgreSQL ignorada por falta de banco descartável configurado. Não foram verificados teclado virtual em dispositivo físico, leitor de tela ou escritas financeiras reais nesta rodada.


### Cartão de crédito no formulário — 01/11/2026

“Cartão de crédito” está disponível em “Forma de pagamento”. Sua seleção mantém os campos comuns, troca a conta pelo cartão e apresenta parcelas com valor inicial 1. Compras usam o fluxo de preview e escrita `credit_purchase`, inclusive em uma parcela; não são enviadas como despesas em conta corrente. Categoria única recebe o total da compra e o rateio permanece opcional.

O roteiro `scripts/validate-new-transaction.cjs` passou novamente em 320, 390 e 1440 px, verificando cartão, total, categoria, 1 e 3 parcelas no payload de preview e retorno ao débito sem perder o valor. API simulada, sem escrita real em banco. Evidências da rodada: `/tmp/marvin-new-transaction-4LlsXa`. Suíte web: 32 testes aprovados e uma integração PostgreSQL ignorada.


## Criação de categoria durante uma nova transação — 2026-11-01

`category-picker.tsx` permite criar categoria raiz ou subcategoria de mesmo tipo e selecioná-la sem perder os campos da transação. A escrita é separada e essa consequência aparece no diálogo. Reutiliza `POST /api/v1/categories`, CSRF e a mesma chave idempotente em uma nova tentativa do mesmo payload. Categorias locais equivalentes por nome, tipo e pai são selecionadas sem outra escrita.

Validação `scripts/validate-inline-category.cjs` aprovada com Chromium em 320, 390 e 1440 px, servidor de produção em cópia temporária sem arquivos `.env`, conexão DB inválida e API interceptada. Cobriu categoria de receita, subcategoria de despesa, rateio, crédito, criação em diálogo aninhado, preservação de valor/descrição/conta/data, cancelamento sem escrita, falha e retry, headers CSRF/idempotência e categoria existente. Sem erros JavaScript ou overflow horizontal; capturas mobile e desktop inspecionadas. Evidências: `/tmp/marvin-inline-category-evidence-7x1Uuh`.

Typecheck e lint web aprovados; build da cópia isolada aprovado com aviso já existente de plugin Next no ESLint. Suíte web: 33 testes aprovados, zero falhas, uma integração PostgreSQL ignorada por falta de `DATABASE_URL_TEST`. Não houve gravação em produção, teste em telefone físico ou nova validação de banco.

Reexecução com servidor isolado e Playwright externo:

```bash
VISUAL_ISOLATED=1 VISUAL_BASE_URL=http://127.0.0.1:3029 \
PLAYWRIGHT_MODULE=/caminho/node_modules/playwright/package.json \
CHROMIUM_EXECUTABLE=/usr/bin/chromium node scripts/validate-inline-category.cjs
```

## Configurações da plataforma — issue #1

Validação local em 2026-11-04: build de produção, typecheck e lint do workspace web aprovados. Testes web: 35 aprovados e um teste de integração PostgreSQL ignorado por ausência de banco de teste configurado.

Verificação com Chromium headless e respostas HTTP simuladas em 320, 390 e 1440 px: `/settings` acessível, quatro formulários existentes abrem e fecham, navegação desktop marca a página atual e navegação mobile oferece Configurações em Mais. Cadastros ausentes do menu Novo registro e das telas de contas/cartões. Sem overflow horizontal na nova aba ou erros de execução no navegador. Capturas mobile e desktop inspecionadas visualmente. Nenhuma escrita em banco real foi executada; persistência dos formulários não foi revalidada nesta mudança de navegação.

## Animações — issue #33 — 2026-11-23

Mudanças em `apps/web`: entrada por opacidade nas páginas, skeletons por tipo de conteúdo, deslocamento das linhas existentes quando chegam IDs novos e interpolação de gráficos, barras e percentuais. A consulta por SSE mantém o conteúdo anterior durante o carregamento. Sem mudanças em contratos ou regras financeiras.

Verificação local: typecheck, lint e build da Web concluídos; suíte web com 47 testes aprovados e um teste de integração PostgreSQL ignorado por ausência de ambiente de teste configurado. Os testes de identificação cobrem primeira carga, mudança de escopo, refresh duplicado, remoção e inserções.

Chromium com API interceptada e dados sintéticos: viewports 390×900 e 1440×900, ambos com movimento normal e reduzido. Verificados skeleton inicial da listagem, chegada por evento SSE, entrada de página ao navegar, ausência de erros de runtime e de overflow horizontal. Servidor isolado com conexão de banco apontada para porta local indisponível. Roteiro temporário `/tmp/marvin-motion-check.cjs`, sem persistência de dados financeiros. A suavidade dos gráficos e o desempenho em dispositivos físicos ainda exigem avaliação manual; estes checks não medem FPS nem comprovam acessibilidade integral.

### Correção de flicker entre rotas

A análise focada com `improve-animations` identificou dois problemas: `Workspace` remontado em cada página, reiniciando sessão/dados/SSE, e `<main key={section}>` recriando toda a área principal com fade de opacidade 0,4. A correção mantém workspace e shell no layout compartilhado `(workspace)` e aplica opacidade de 0,9 a 1 somente no painel de conteúdo. Login fica fora desse layout; validações servidor de seção e UUID permanecem.

Typecheck, lint e build Web passaram. Suíte: 49 testes aprovados e um teste PostgreSQL ignorado. `scripts/validate-route-transitions.cjs` passou no Chromium em 390×900 e 1440×900, com movimento normal e reduzido, APIs sintéticas e banco isolado inacessível. O roteiro verifica identidade e ausência de remoção do shell com MutationObserver, uma única consulta de sessão e conexão SSE, links entre início/relatórios/transações, voltar/avançar e ausência de overflow/erros de runtime. Dispositivos físicos e medição de FPS continuam fora da validação.

```bash
VISUAL_ISOLATED=1 PLAYWRIGHT_MODULE=/caminho/node_modules/playwright/package.json CHROMIUM_EXECUTABLE=/usr/bin/chromium VISUAL_BASE_URL=http://127.0.0.1:3107 node scripts/validate-route-transitions.cjs
```

Inicie o servidor isolado antes do roteiro, com `DATABASE_URL` apontando para banco descartável ou porta local indisponível. Não use conexão de banco pessoal: o servidor inicia o scheduler financeiro independentemente da interceptação HTTP do navegador.

### Skeletons dentro da estrutura final

O shell e as regiões finais são renderizados desde a consulta de sessão. A estrutura genérica de tela foi substituída por placeholders dentro dos próprios cartões: patrimônio/receitas/despesas, gráficos, distribuição/legendas, últimas movimentações, contas, próximas faturas, filtros/extrato, grupos de previsões, indicadores, resumo, comparação, totais e detalhamento de gastos. Configurações mostra os controles conhecidos desabilitados; o formulário inline mantém os campos reais desabilitados e aplica aparência de skeleton, sem trocar o grid ao receber referências.

Atualização de 25/12/2026: cada skeleton repete o desenho do conteúdo que substitui. `SeriesChartSkeleton` ocupa 256/288 px mais a legenda, que quebra linha como a real, e tem quatro formas para os gráficos do Início e de Relatórios (resultado, linhas acumuladas, barras empilhadas e barras com a linha do total), além das barras sem linha da visão Pluggy; `MoneyFlowSkeleton` segue o fluxo do dinheiro; `TableSkeleton` reserva as linhas do detalhamento mensal; `CategorySkeleton` repete as linhas com barra de `CategorySpendingList`; `DonutSkeleton` segue o anel dos gráficos de meio de pagamento e da carteira; Investimentos reserva os mesmos cartões da tela carregada. A troca usa opacidade em 200 ms, desativada com `prefers-reduced-motion`. Regiões de listas e categorias têm alturas mínimas; os registros continuam podendo crescer conforme a quantidade e o tamanho do conteúdo, sem clipping. Estados vazios de gráficos também preservam a área. Status de atualização não inserem parágrafos visuais acima do conteúdo.

Validação local: lint Web e 49 testes aprovados, com um teste de integração PostgreSQL ignorado. Build e `tsc --noEmit` passaram em cópia temporária isolada da Web, com o mesmo código e dependências, para não disputar `.next` com o servidor de desenvolvimento ativo. Tentativas no diretório original encontraram manifests inconsistentes durante essa concorrência; não eram erros TypeScript da mudança.

`scripts/validate-loading-layout.cjs` verifica nove rotas em 390×900 e 1440×900, com APIs sintéticas liberadas separadamente para referências, resumo, analytics e gastos. Compara posições verticais e larguras dos cartões, títulos de seção e formulário durante o carregamento e após todas as respostas, exige a remoção dos skeletons e verifica overflow/erros de runtime. Tolerâncias: 3 px na posição e 1 px na largura. A validação de navegação persistente também passou nas duas larguras, com e sem movimento reduzido. Capturas do resumo, relatório e formulário foram inspecionadas. Estes cenários usam quantidades representativas de registros, não garantem ausência absoluta de layout shift para listas arbitrárias, textos extremos, estados de erro ou ausência de conta no formulário.

```bash
VISUAL_ISOLATED=1 PLAYWRIGHT_MODULE=/caminho/node_modules/playwright/package.json CHROMIUM_EXECUTABLE=/usr/bin/chromium VISUAL_BASE_URL=http://127.0.0.1:3107 node scripts/validate-loading-layout.cjs
```

O servidor deve estar isolado, sem credenciais de banco pessoal, como no roteiro de transições acima.

## Relatórios da issue #32 — 2026-12-25

Dados fictícios da demonstração e APIs sintéticas, em Chromium.

- Tela mensal em 390, 1024 e 1440 px e anual em 390 e 1440 px, sem rolagem horizontal nem erro de página. Capturas em [screenshots/issue-32](screenshots/issue-32).
- Em 390 e 1440 px, a categoria abre por teclado, o total do diálogo coincide com o relatório, Escape devolve o foco à categoria e o link abre Transações com categoria e período filtrados. Em 1440 px, também foram acionados o fluxo do dinheiro e uma célula do detalhamento mensal.
- Os itens abaixo foram repetidos em 25/12/2026 sobre a revisão da interface, com os tokens e textos dela aplicados a Relatórios. As capturas são dessa versão.
- `scripts/validate-visual.ts`: todos os cenários passaram em 390 e 1440 px.
- `scripts/validate-demo.mjs`: a primeira execução, em paralelo com o roteiro visual, excedeu o tempo em Configurações. As três seguintes passaram em 390 e 1440 px.
- `scripts/validate-loading-layout.cjs`: não aprovado. Contas, Cartões e Faturas ficam estáveis; as outras seis rotas falham nas duas larguras, inclusive Relatórios, que ainda desloca blocos quando a quantidade de categorias difere da reserva.

Não houve teste em dispositivo físico nem com leitor de tela.

## Gráfico compartilhado entre Início e Relatórios — 2026-12-25

Dados fictícios da demonstração e APIs sintéticas, em Chromium, sobre a versão de Relatórios acima.

- Evolução mensal no Início em 390 e 1440 px, nos modos mês, ciclo e ano, sem rolagem horizontal nem erro de página. Capturas em [screenshots/grafico-compartilhado](screenshots/grafico-compartilhado).
- Visão Pluggy com resposta simulada de 25 dias, incluindo um dia de reembolso líquido, nas mesmas larguras. Não houve teste com uma conexão real.
- `pnpm test` com PostgreSQL 17 descartável: 201 testes aprovados, nenhum ignorado.
- `scripts/validate-visual.ts` passou em 390 e 1440 px. `scripts/validate-demo.mjs` passou em três execuções seguidas.
- `scripts/validate-loading-layout.cjs`: não aprovado, com as mesmas falhas nas mesmas seis rotas da versão anterior.

Não houve teste em dispositivo físico nem com leitor de tela.

## Uso no celular — 2026-12-27

Dados fictícios da demonstração e APIs interceptadas, em Chromium. Comparações antes e depois em [screenshots/mobile](screenshots/mobile). Decisão sobre diálogos no [ADR 0024](adr/0024-mobile-dialogs.md).

- Telas e diálogos da demonstração em 360 e 390 px, sem rolagem horizontal. Login e painel do Pluggy com respostas simuladas nas mesmas larguras. Conferência das telas principais em 1440 px.
- `scripts/validate-visual.ts`: 184 de 184 verificações, além de `--audit`, `--entries` e `--statements`. Inclui o novo cenário de Voltar e descarte. O contador de filtros passou a ser lido com o painel fechado, porque o painel é modal no celular.
- `scripts/validate-inline-category.cjs`: passou em 320, 390 e 1440 px, atualizado para a criação de categoria dentro do formulário. Também verifica que a transação não é enviada enquanto a categoria está sendo criada.
- `scripts/validate-demo.mjs` e `scripts/validate-route-transitions.cjs`: passaram em 390 e 1440 px.
- 40 fechamentos seguidos de `/new`, com esperas aleatórias, terminaram no endereço correto. Antes da correção, a navegação às vezes era desfeita.
- `scripts/validate-loading-layout.cjs`: não aprovado, com o mesmo resultado da versão anterior em cada rota, nas duas larguras. Uma execução a frio falhou também no Início e não se repetiu.
- `scripts/validate-new-transaction.cjs`: não aprovado, com a mesma falha da versão anterior, ao esperar "Confirmar e salvar".
- `pnpm perf:check`: a primeira execução falhou em `/reports`, com 73 consultas SQL para o limite de 60. As duas seguintes passaram com 52, igual à versão anterior. A mudança não altera consultas.

Não houve teste em dispositivo físico. Falta conferir em iPhone e Android o teclado virtual, as áreas seguras, o gesto de voltar e a pergunta antes de descartar.
