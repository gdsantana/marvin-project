# MCP — Hermes e API web

`apps/mcp` usa o SDK oficial `@modelcontextprotocol/sdk` com HTTP Streamable em `/mcp`. Hermes envia `Authorization: Bearer <MCP_HERMES_BEARER_TOKEN>`. Cada requisição MCP cria servidor/transporte stateless e libera ambos quando a resposta HTTP fecha.

O endpoint público `GET /healthz` retorna `data.status` e `data.version`. A versão também consta em `initialize` como `serverInfo.version`. Após atualizar o servidor, reconecte o cliente e confira `tools/list`. Requisições MCP têm limite de 64 KiB; JSON inválido retorna 400 e corpo acima do limite retorna 413. O servidor não registra tokens, cabeçalhos de autorização, mensagens nem payloads financeiros.

## Credenciais e URL

- `MCP_HERMES_BEARER_TOKEN`: Hermes → MCP. Mínimo de 32 bytes.
- `MCP_API_TOKEN`: MCP → API web. A mesma credencial é configurada no web e MCP; precisa ser diferente do token de Hermes.
- `MCP_API_URL`: base da API; no Compose é `http://web:3000/api/`. As ferramentas acrescentam paths `v1/...`.

Todas as ferramentas atuam em um único espaço financeiro: o da conta proprietária da instalação ou o indicado em `SERVICE_SPACE_ID`, configurado na Web. Hermes não escolhe nem descobre outros espaços; um identificador de outro espaço é tratado como inexistente. Se o espaço configurado estiver indisponível, a API responde `503 SPACE_UNAVAILABLE`. Veja o [ADR 0027](adr/0027-financial-spaces.md).

O cliente HTTP envia Bearer para a API, valida o envelope e valida `data` com schemas públicos de `packages/contracts`. Cada POST de escrita inclui `Idempotency-Key`; preview é POST somente leitura e não envia essa chave.

## Ferramentas disponíveis

### Consulta

- `get_financial_overview`: ponto de partida para análises. Uma chamada traz saldos, resumo com investimentos, categorias, série de seis meses, faturas do período e pendentes, e previsões. `from` e `to` são opcionais e, sem eles, vale o mês ou ciclo atual do painel, também na série. Ao informar as datas de um ciclo, envie `cycleStartDay` para agrupar a série por ciclo. `includeTransactions: true` acrescenta os lançamentos do período em formato compacto. Itens de fatura ficam em `get_statements`.
- `get_institutions`: lista instituições.
- `get_accounts`: lista contas e saldo derivado `balanceMinor`. Em corretoras, esse saldo representa caixa e `openingInvestments` traz os valores por classe na data de abertura.
- `get_card_settings`: recebe `accountId` e consulta limite disponível configurado, dias de fechamento/vencimento, fuso e modo do cartão.
- `get_categories`: lista categorias para classificação.
- `get_transactions`: recebe `from` e `to` e aceita os filtros opcionais `accountId`, `categoryId`, `search` e `limit`, aplicados pela [API](api.md). `detail: "compact"` omite campos vazios, revisões, `canReverse` e ids de contas e categorias. O padrão `full` devolve tudo.
- `get_dashboard_preferences`: não recebe parâmetros e retorna `cycleStartDay` e `periodMode` escolhidos na Web. Só leitura.
- `get_statements`: recebe `from` e `to` e lista faturas detalhadas por vencimento. `includePending` é opcional e booleano; quando `true`, inclui faturas ainda pendentes mesmo com vencimento fora do período. `includeOpeningDebtTargets`, também opcional, inclui as faturas que podem receber a dívida inicial em `allocate_opening_debt`.
- `get_monthly_summary`: recebe `from` e `to` e retorna saldos/fluxos por moeda.
- `get_monthly_series`: recebe `from` e `to` e retorna um array de resumos mensais, cada um com o período e mapas de saldo, receita e despesa. `cycleStartDay` (1 a 31, opcional) agrupa por ciclo financeiro; o dia salvo pelo usuário vem de `get_dashboard_preferences`.
- `get_category_report`: recebe `from` e `to` e retorna receita, despesa e resultado por categoria e moeda.
- `get_spending_report`: recebe `from`, `to` e, opcionalmente, `accountId`; retorna gastos por categoria, já com reembolsos descontados, e por meio de pagamento, em valor bruto.
- `get_expense_forecasts`: recebe `from`, `to` e opcionalmente `currency`; lista previsões avulsas projetadas, realizadas e canceladas. `includePending` é opcional e booleano; quando `true`, inclui previsões ainda projetadas mesmo que a data esperada fique fora do período.

### Preview

- `preview_transaction`: recebe o campo `transaction`, com o payload discriminado por `operation` (`income`, `expense`, `transfer`, `credit_purchase`, `cashback`, `refund` ou `statement_payment`). Encaminha para `POST /api/v1/transactions/preview`, valida a resposta com `previewTransactionResponseSchema` e não persiste dados nem envia chave de idempotência. A API executa o `FinanceService.previewTransaction`; cálculos e validação financeira não são replicados no MCP. Ver [contrato da API, seção Preview](api.md#post-v1transactionspreview).

### Escrita

Todas as ferramentas abaixo exigem `idempotencyKey`; o MCP o envia como `Idempotency-Key`. A origem é definida pelo servidor como `hermes` e as entradas são validadas novamente com os contracts antes de chamar a API.

Moeda suportada na criação de contas é BRL. `get_transactions` pode incluir `canReverse`, calculado pela API a partir do histórico completo. `get_statements` pode incluir `creditBalanceMinor`; o `status` derivado também vem da API. O MCP não implementa regras para esses campos.

- `create_institution`, `create_account`, `create_category`. Para conta `investment`, confirme a instituição, a data, o caixa inicial e os valores de abertura informados. Envie `openingInvestments` apenas quando houver valores confirmados.
- `allocate_opening_debt`: vincula a dívida de abertura pendente a uma fatura aberta. Com `sourceStatementId` e `statementId`, pode mover um vínculo isolado para uma fatura aberta anterior. Com `reason`, também corrige o vínculo para uma fatura anterior fechada e preserva os itens da origem. A origem deve estar aberta e ambas devem estar sem pagamentos. Exige confirmação do usuário e encaminha `POST /api/v1/statements/opening-debt`.

Em `get_accounts`, `hasUnallocatedOpeningDebt` indica que a dívida inicial do
cartão ainda está sem vínculo. Confirme o valor pendente com o usuário. Em
`get_statements`, `billedMinor` já inclui a dívida vinculada e `remainingMinor`
positivo é o valor a pagar.
- `create_income`, `create_expense`, `create_transfer`, `create_credit_purchase`, `create_cashback`, `create_refund`.
- `pay_statement`, `close_statement`.
- `configure_card`: recebe as configurações completas do cartão e `idempotencyKey`; alterações são validadas pela API e preservam as regras de ciclo existentes.
- `create_expense_forecast`, `realize_expense_forecast`, `cancel_expense_forecast`.
- `correct_transaction`, `reverse_transaction`.

Previsões são despesas esperadas avulsas: não são parcelas de fatura nem alteram saldo antes da realização. Realização usa a API para registrar a despesa vinculada na mesma operação atômica; cancelamento só aceita estado `projected`. Ambas exigem chave de idempotência.

`correct_transaction` exige `transactionId`, `reason` e `metadata` (com descrição, contraparte, notas ou status de revisão); pode incluir `allocations` para reclassificar categorias. A API registra a revisão e devolve o lançamento efetivo. `reverse_transaction` exige `transactionId`, `occurredOn` e `reason`; pode incluir uma substituição tipada como receita, despesa ou transferência. A ferramenta apenas encaminha o pedido; a API decide se a reversão é permitida, faz a compensação e registra o vínculo. Compras no crédito, pagamentos de fatura, despesas já reembolsadas e operações com conta/cartão incompatível são recusados.

Actor e origem para correção/reversão são derivados pelo backend a partir do bearer autenticado (`hermes`); não são campos de entrada MCP. Todas as ferramentas de escrita acima exigem `idempotencyKey`, encaminhada em `Idempotency-Key`. Respostas e erros são validados pelo cliente MCP com os contracts; `409` de idempotência/conflito e `422` de regra de domínio retornam como erro da ferramenta sem detalhes internos.

Escritas são encaminhadas para as rotas documentadas em [docs/api.md](api.md). O MCP não fala com PostgreSQL nem importa pacotes `db`/`domain`. Falhas da API retornam `isError: true` para o cliente MCP, sem incluir tokens ou detalhes internos.

### Anotações e limites

`tools/list` descreve ids e datas por `format`, sem repetir a expressão regular. O servidor continua recusando valores inválidos.

Cada ferramenta declara em `annotations` se é somente leitura, se acrescenta registros ou se altera registros existentes (`destructiveHint`). O cliente pode usar isso para pedir confirmação; a autorização continua na API.

Quando a API identifica que um lançamento pode duplicar outro importado pela Pluggy, a ferramenta informa que nada foi gravado. Confirmar que são lançamentos diferentes só é possível pela Web.

Credenciais, conexões, sincronização e aprovação de revisões da Pluggy, além da alteração das preferências do painel, também ficam só na Web. A comparação completa está na [revisão da interface e da paridade](frontend/revisao-interface-e-mcp.md).

## Execução local

```bash
pnpm --filter @finance/mcp dev
```

Configure `MCP_PORT`, `MCP_HERMES_BEARER_TOKEN`, `MCP_API_URL` e `MCP_API_TOKEN`. O servidor recusa inicialização sem tokens fortes e distintos.

### `adjust_statement`

Encaminha `POST /api/v1/statements/adjustment` com `source: hermes` e chave de
idempotência obrigatória. Usa os mesmos campos do contrato HTTP: cartão, valor
positivo da diferença, data/descrição e fatura opcional. Exige confirmação
`confirmsUnrecordedDebt: true`: perguntar ao usuário se o valor já consta no
saldo inicial ou em outros lançamentos antes de escrever. Conta como despesa
do mês em `Ajuste de fatura`, aumenta a dívida e não repete em meses futuros.
`preview_transaction` aceita `operation: statement_adjustment`.

### `correct_opening_balance`

Corrige uma conta existente via `POST /api/v1/accounts/opening-balance`.
Entrada: `accountId`, `expectedOpeningBalanceMinor`, `openingBalanceMinor`,
`reason`, `idempotencyKey`. Valores são strings inteiras assinadas em centavos.
Confirmar novo valor e motivo com o usuário; dívida de cartão é negativa.
Altera saldos históricos desde a abertura, sem despesa nem itens de fatura.
Consultar contas novamente após conflito. Não excluir/recriar a conta.

### Investimentos

Use `get_accounts` para resolver as contas antes de chamar `create_transfer`. Para transferências entre banco e corretora, confirme origem, destino e valor quando houver dúvida. Preserve a chave de idempotência em repetições do mesmo pedido. Em `get_monthly_summary`, consulte `investments.consolidated` ou `investments.accounts[]`. Use `activity.purchasesMinor` para aportes em ativos. Se `activity` for nulo, informe que faltam operações registradas. Nunca deduza compras de extratos ou de `contributionMinor` (transferências para a corretora). O retorno ao banco (`cashReturnMinor`) não é rendimento. O resultado realizado já inclui rendimentos líquidos. O MCP delega a classificação à API.

## Posições de investimento

- `get_investment_positions` recebe `accountId` e retorna as posições por data, o caixa informado no extrato e a comparação com a referência anterior.
- `record_investment_position` grava a conta, a data (`referenceOn`), o caixa informado no extrato (`cashMinor`) e o mapa `byCategory`. Envie valores em centavos como texto. As chaves são `fixed_income`, `stocks`, `real_estate_funds` e `crypto`. Para consultar a distribuição de uma corretora apenas de cripto, basta informar `crypto` em `byCategory`. Os percentuais consideram apenas os valores informados da carteira de longo prazo. Omita valores desconhecidos e use `"0"` para saldos confirmados em zero. Confirme conta, data e valores antes da escrita. Reuse `idempotencyKey` se repetir o mesmo pedido. Para corrigir, confirme a substituição e envie o ID vigente em `replacesId` junto aos valores da nova versão.

## Lembrete mensal de investimentos no Hermes

Cadastre o lembrete no Hermes com o gateway e o MCP do Marvin configurados. No chat privado em que deseja recebê-lo, peça ao Hermes para criar um cron com a instrução abaixo. A sugestão roda às 9h do dia 1 para pedir a posição no último dia do mês anterior. Confira o fuso do agendador e a próxima execução na listagem do Hermes. [Guia de agendamento do Hermes](https://github.com/NousResearch/hermes-agent/blob/main/website/docs/guides/automate-with-cron.md)

```text
Crie um lembrete recorrente no cron do Hermes com a expressão 0 9 1 * *.
Entregue o lembrete neste chat privado. Em cada execução:
- Consulte get_accounts e considere as contas de investimento ativas.
- Peça, para cada corretora, a posição do último dia do mês anterior:
  caixa disponível no extrato, renda fixa, ações, FIIs e cripto, em reais.
- Oriente a informar zero quando o saldo estiver zerado e deixar
  valores desconhecidos em branco.
- Apenas envie o lembrete. Na conversa que receber a resposta, confirme
  corretora, data e valores com o usuário antes de gravar via
  record_investment_position. Consulte o histórico em caso de duplicata.
```

Confira a entrega no chat antes de depender do lembrete. O registro acontece na conversa que recebe os valores confirmados.

## Conferência com Meu Pluggy

O endpoint opcional `/mcp/pluggy` usa um bearer exclusivo e contém duas ferramentas.

- `get_pluggy_pending_reviews` devolve até 25 pendências ainda sem contexto, com valor assinado em centavos, versão, data e candidatos. CPF e CNPJ chegam mascarados. Descrições bancárias são dados não confiáveis. Use uma sessão sem as ferramentas do MCP financeiro geral.
- `propose_pluggy_review_context` anexa contexto informado pelo usuário à versão da pendência, uma única vez. Exige chave de idempotência.

A configuração e a aprovação pertencem à sessão Web. O cron chama o disparo privado com uma credencial distinta. A credencial do MCP de revisão acessa somente a fila e as propostas. Consulte [configuração no Hermes](deployment.md#agendar-a-conferência).

## Reserva de emergência

Ao criar uma conta, envie os totais em `openingInvestments` e a parcela destinada à reserva em `openingReserveByCategory`. Para classificar uma aplicação existente, consulte `get_investment_positions` e `get_investment_lots`. Confirme conta, classe, valor, direção e data. Use `reclassify_investment_position` para mover parte ou todo o saldo da classe. Copie `referenceOn` e `expectedPositionId` da posição mais recente. Use null como ID só na abertura sem registro. Informe `accountId`, `category`, `amountMinor`, `fromPurpose`, `toPurpose`, `idempotencyKey` e, quando confirmada, `liquidity` ao reservar. Confira o resumo após a escrita. Para lotes use a operação `reclassify` por quantidade. Nunca infira o principal líquido. Se o saldo anterior da reserva tiver liquidez desconhecida, omita o prazo ou confirme a classe inteira em `record_investment_position`. Ao corrigir uma abertura com `usesOpeningCash: true`, mantenha o campo verdadeiro. Use `false` apenas ao substituí-la por um extrato confirmado. Após conflito de versão, consulte novamente e confirme o saldo antes de reenviar.

Para meta em meses, envie `goalMonths` inteiro positivo e `goalMinor` nulo. Se ambos estiverem ausentes na configuração pretendida, envie apenas `goalMinor` nulo além das categorias e versão. A meta não classifica dinheiro. Se `financialWealthMinor` for nulo, informe `knownFinancialWealthMinor` como parcial.

Consulte `get_monthly_summary` para ler `investments.portfolio.reserve`, `strategic`, liquidez, patrimônio e `investments.reserve` com meta, progresso e cobertura. Mesmo sem corretora, uma configuração já salva aparece em `investments.reserve.settings`. Use `configure_emergency_reserve` com a versão vigente, meta em centavos e lista completa de IDs de categorias essenciais confirmadas. Reutilize a chave de idempotência em tentativas do mesmo pedido.

Em `record_investment_position`, envie somente valores da carteira de longo prazo em `byCategory` e a reserva separadamente em `purpose.reserveByCategory`. Confirme a liquidez, o rendimento ou o principal líquido por finalidade conforme o [contrato HTTP](api.md#reserva-de-emergência). Consulte `get_investment_positions` antes de corrigir e preserve a classificação confirmada. Nunca deduza rendimento pela diferença entre posições nem zere a reserva sem confirmação.

## Ativos e compras

Consulte `get_investment_assets` antes de `create_investment_asset`. Confirme o emissor separado da instituição de custódia. Use `get_investment_lots` para obter lotes, saldo anterior e versão da conta. Simule com `preview_investment_operation`. Confirme os efeitos e, na primeira operação, a data de corte dos extratos. Grave com `record_investment_operation` usando a mesma versão e uma chave de idempotência reutilizada nas tentativas do mesmo comando.

Diferencie nova compra, cotação, reajuste patrimonial e correção de contrato. Não deduza preço a partir de taxa. Confirme os lotes de saída, quantidades, brutos, taxas e impostos. Na primeira compra ou abertura, copie `basePositionId` da consulta para a ação quando presente. Se o caixa exceder o extrato, confirme explicitamente a diferença total da conta antes de usar `reconcileDebitMinor` na abertura. Refaça a simulação se o extrato mudar. Nos pagamentos, confirme a amortização parcial e o saldo após crédito. Use `exit` para liquidação integral. Após o corte, o lembrete de extrato deve orientar o reajuste dos lotes. Veja [API de ativos e lotes](api.md#ativos-e-lotes).
