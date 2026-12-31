# API HTTP do web

Esta é a API v1 implementada em `apps/web`; o navegador e o MCP usam os mesmos endpoints. Todos os valores monetários na API são **strings decimais de unidades mínimas** (centavos de BRL, única moeda suportada). A API valida entradas e saídas com os schemas exportados de `@finance/contracts`. O `apps/web` injeta `FinanceRepository` no `FinanceService`; regras de saldo, fatura, parcelamento, reembolso, preview e relatório ficam no domínio.

Base local: `http://localhost:3000/api`. Em produção, use a origem HTTPS privada configurada em `APP_ORIGIN`.

## Autenticação

- **Navegador:** `POST /auth/login` recebe `{"username":"owner","password":"..."}`. Username é normalizado com trim e lowercase; senha é preservada. A senha é verificada contra hash scrypt no PostgreSQL. Cookie opaco `marvin_session` identifica sessão revogável de sete dias (`HttpOnly`, `SameSite=Strict`, `Secure` em produção); `marvin_csrf` mantém CSRF. Usuários inativos não autenticam.
- **Escritas do navegador:** envie `X-CSRF-Token` com o valor retornado por `GET /auth/session`; o cookie CSRF também deve estar presente. `Origin` precisa corresponder exatamente à origem de `APP_ORIGIN`.
- **MCP:** envie `Authorization: Bearer <MCP_API_TOKEN>`. Essa credencial é independente da sessão web e dispensa CSRF. Nunca a envie ao navegador.
- Endpoints financeiros exigem sessão ou bearer. `GET /health` é público e não revela estado do banco nem dados privados.
- O login admite cinco tentativas por usuário e trinta no total por janela de 15 minutos, reservadas atomicamente no PostgreSQL antes do hash, inclusive para usuários desconhecidos. O sucesso limpa a janela daquele usuário; o bloqueio retorna `429` com `Retry-After: 900`. Não há confiança em headers de proxy.
- Toda rota financeira atua em um espaço. O navegador o indica em `X-Finance-Space: <uuid>`; sem o cabeçalho, vale o espaço próprio do usuário. O bearer usa sempre o espaço do serviço e ignora o cabeçalho. Veja [Espaços financeiros](#espaços-financeiros).

## Envelope e erros

Sucesso:

```json
{"ok":true,"data":{}}
```

Erro:

```json
{"ok":false,"error":{"code":"VALIDATION_ERROR","message":"Confira os campos informados.","details":{}}}
```

Status usados: `400` JSON/validação/chave ausente, `401` sessão/bearer inválido, `403` CSRF/origem, `404` recurso ausente, `409` conflito ou reutilização divergente da chave de idempotência, `413` corpo acima do limite e `422` regra do domínio. Erros de autenticação podem incluir `RATE_LIMITED` (`429`) e configuração ausente (`503`). Falhas inesperadas retornam `500` sem detalhes internos.

| Código | Significado |
|---|---|
| `VALIDATION_ERROR` | Entrada inválida; `details` contém caminhos de campo quando aplicável. |
| `NOT_FOUND` | Identificador não encontrado. |
| `CONFLICT` | Estado atual não permite a operação. |
| `IDEMPOTENCY_CONFLICT` | A chave já foi usada com outro payload. |
| `INSUFFICIENT_STATEMENT_BALANCE` | Pagamento maior que o saldo a pagar. |
| `SPACE_FORBIDDEN` | `403`. A sessão não participa do espaço, ele não existe ou a ação cabe só a quem o administra. |
| `SPACE_READ_ONLY` | `403`. O participante tem acesso somente de leitura. |
| `SPACE_UNAVAILABLE` | `503`. O espaço do token de serviço não foi encontrado ou `SERVICE_SPACE_ID` é inválido. |
| `CURRENCY_MISMATCH` | Moedas incompatíveis; não há conversão automática. |
| `INVALID_ACCOUNT_TYPE`, `INVALID_CATEGORY`, `INVALID_REFUND` | Regra de tipo, classificação ou vínculo violada. |

## Saúde e sessão

### `GET /health`

Público; não consulta o banco.

```json
{"ok":true,"data":{"status":"ok"}}
```

### `POST /auth/login`

JSON: `{"username":"owner","password":"senha local"}`. Valida credenciais no banco usando scrypt e aplica rate limit. Responde `{"ok":true,"data":{"authenticated":true}}` e define os cookies.

### `GET /auth/session`

Retorna `{"ok":true,"data":{"authenticated":true,"csrfToken":"...","user":{"id":"UUID","username":"owner"},"dashboardPreferences":{"cycleStartDay":1,"periodMode":"calendar"}}}` quando a sessão é válida. Sem sessão, `authenticated` é `false` e os demais campos são `null`. Indisponibilidade do banco retorna `503 AUTH_UNAVAILABLE`. Respostas de sessão não são armazenáveis em cache.

### `GET /auth/preferences`

Devolve `cycleStartDay` e `periodMode` da única pessoa usuária, no mesmo formato do `PATCH`. Aceita sessão web ou bearer MCP. Sem usuário ativo, retorna `404 NOT_FOUND`.

### `PATCH /auth/preferences`

Atualiza a preferência da conta autenticada no navegador e devolve `{ "ok": true, "data": { "cycleStartDay": 21, "periodMode": "financial" } }`. Cada requisição aceita um campo, `cycleStartDay` com inteiro de 1 a 31 ou `periodMode` com `calendar` ou `financial`. Exige sessão web, origem válida e CSRF; o bearer MCP recebe `403 FORBIDDEN`.

### `DELETE /auth/session`

Revoga a sessão no banco e apaga cookies. Exige `Origin` permitido e `X-CSRF-Token` quando existe sessão.

## Consultas

Todas as consultas abaixo exigem sessão web ou bearer MCP. Respostas de sucesso seguem os schemas `accountsResponseSchema`, `institutionsResponseSchema`, `categoriesResponseSchema`, `transactionsResponseSchema`, `statementsResponseSchema` e `monthlySummaryResponseSchema` em `packages/contracts`.

### `GET /v1/institutions`

Lista `id`, `name` e `isArchived`; não retorna credenciais bancárias.

### `GET /v1/accounts`

Lista nome, instituição, tipo, moeda, saldo inicial, data-base, status de arquivamento e `balanceMinor` derivado pelo domínio. Para cartão, também inclui `availableCreditMinor` (string ou `null`, quando não existe limite configurado); saldo usa a convenção de passivo assinado.

`hasUnallocatedOpeningDebt` sinaliza um cartão ativo com saldo inicial negativo sem vínculo em qualquer fatura, inclusive fora do período exibido. Confirme o valor ainda pendente antes de vinculá-lo.

### `GET /v1/categories`

Lista nome, tipo, categoria superior e status de arquivamento.

### `GET /v1/transactions?from=YYYY-MM-DD&to=YYYY-MM-DD`

Filtros opcionais, combinados com "e":

- `accountId`: lançamentos que movimentam a conta ou o cartão, inclusive em qualquer lado de uma transferência.
- `categoryId`: lançamentos com ao menos uma alocação nessa categoria exata, sem incluir subcategorias.
- `search`: trecho de 1 a 100 caracteres da descrição, contraparte ou notas, sem diferenciar acentos nem maiúsculas.
- `limit`: quantidade máxima, de 1 a 500, a partir do mais recente. É aplicado depois dos outros filtros.

Os filtros consideram os dados já corrigidos e devolvem o lançamento inteiro. `canReverse` continua calculado pelo histórico completo. Filtro inválido retorna `400 VALIDATION_ERROR`; conta ou categoria inexistente, `404 NOT_FOUND`.

Consulta o intervalo inclusivo por data econômica e retorna `id`, tipo, data econômica e de postagem, descrição, contraparte, notas, forma de pagamento, origem, estado de revisão, lançamentos por conta/moeda e alocações por categoria. Valores das entradas/alocações são strings em unidades mínimas; transferências preservam suas duas pontas. A ordenação é decrescente pela data econômica e, no mesmo dia, pelo instante de criação do registro; empates usam o ID como critério estável.

### `GET /v1/statements?from=YYYY-MM-DD&to=YYYY-MM-DD`

`openingDebtMinor` identifica a dívida de abertura já incluída em `billedMinor`;
é `null` quando a fatura não tem esse vínculo. O valor não aparece em `items`,
pois não tem transação de origem.

As compras geram entradas negativas no saldo do cartão e itens positivos na
fatura. O total da fatura soma a dívida de abertura vinculada aos itens do
ciclo, incluindo créditos com sinal negativo. `remainingMinor` é o total
menos os pagamentos.

Lista faturas com dívida inicial, itens ou pagamentos cujo vencimento está no intervalo inclusivo: cartão e moeda, datas do ciclo, status, itens, pagamentos, total faturado, pago e saldo restante. Parcelas projetadas não são novas movimentações de conta.
Com `includeOpeningDebtTargets=true`, inclui também faturas fechadas vazias
dentro do período quando são anteriores ao vínculo atual em uma fatura aberta
de um cartão ativo.

### `GET /v1/cards/settings?accountId=<uuid>`

Retorna as configurações atuais do cartão: `accountId`, `creditLimitMinor`, dias de fechamento/vencimento, fuso horário, modo manual/automático e `reportingAccountId` (UUID ou `null`). `accountId` precisa apontar para uma conta de cartão.

### Leituras combinadas

Cada rota lê um único snapshot e devolve, sob as chaves indicadas, o mesmo conteúdo das rotas individuais. Parâmetro inválido retorna `400 VALIDATION_ERROR`. Ver [ADR 0023](adr/0023-bulk-reads-and-combined-endpoints.md).

#### `GET /v1/workspace?from=YYYY-MM-DD&to=YYYY-MM-DD`

Dados de apoio das telas: `accounts`, `categories`, `institutions`, `transactions`, `statements` e `forecasts`. Faturas e previsões incluem pendências fora do período, e faturas incluem os destinos possíveis da dívida inicial.

- `statementsTo`: data final das faturas. Sem valor, usa `to`.
- `includeTransactions=true`: lista os lançamentos do período. Sem este parâmetro e sem `latestTransactions`, `transactions` vem vazio.
- `latestTransactions`: de 1 a 500. Lista os mais recentes até hoje, qualquer que seja o período, sem os cancelados.

#### `GET /v1/reports/dashboard?from=YYYY-MM-DD&to=YYYY-MM-DD&seriesFrom=YYYY-MM-DD`

`summary`, `categories` e `series`. A série vai de `seriesFrom` a `to` e aceita `cycleStartDay`.

#### `GET /v1/reports/details?from=YYYY-MM-DD&to=YYYY-MM-DD&trendsFrom=YYYY-MM-DD`

`trends`, de `trendsFrom` a `to`, com até 24 meses, e `days`, as despesas por dia. Com `previousFrom` e `previousTo`, anteriores a `from`, `previous` traz `categories` e `days` desse período. Sem eles, é `null`.

#### `GET /v1/overview?from=YYYY-MM-DD&to=YYYY-MM-DD`

Resposta curta para análise: `accounts` com saldo e limite, `summary`, `categories`, `series` dos últimos seis meses, `statements` do período e pendentes, sem itens nem pagamentos, e `forecasts`. Sem `from` e `to`, usa o mês ou ciclo atual do painel. Com `cycleStartDay` (1 a 31), a série é agrupada por ciclo; sem datas, ele vem da preferência do painel. Com `includeTransactions=true`, traz também `transactions` do período em formato compacto. É a rota de `get_financial_overview` no MCP.

### `GET /v1/reports/summary?from=YYYY-MM-DD&to=YYYY-MM-DD`

Resumo de saldos por moeda (até `to`) e receitas/despesas do intervalo. Campos: `from`, `to`, `balancesByCurrency`, `incomeMinorByCurrency`, `expenseMinorByCurrency`. O domínio exclui transferências próprias dos totais econômicos. Na presença de contas de investimento, o resumo inclui `investments` com:

- `bankCashMinor`, o saldo de contas correntes e poupanças até `to`.
- `consolidated` e `accounts`, com `cashMinor` até `to`, `contributionMinor`, `contributionCount`, `cashReturnMinor` e `cashReturnCount` no intervalo inclusivo. Os campos `contribution*` medem transferências do banco para a corretora e `cashReturn*` medem o caminho inverso.
- `activity` em cada escopo reúne operações de ativos liquidadas no intervalo. É `null` sem compras, saídas ou pagamentos registrados. Em centavos como texto, `purchasesMinor` soma custos de compra, `exitsMinor` soma valores líquidos de vendas, resgates e vencimentos, `incomeMinor` soma pagamentos líquidos descontado o principal amortizado e `realizedMinor` inclui esse rendimento e o resultado líquido das saídas após baixa do custo. Não some rendimento ao resultado.
- `openingByCategory` em cada escopo, com valores por classe nas datas de abertura. Cada conta traz também `accountId`, `name` e `openingDate`.

O histórico de transações expõe `investmentFlow` como `contribution` ou `cash_return` para transferências entre corretora e conta corrente ou poupança. Transferências entre corretoras entram no caixa e ficam fora das duas contagens.

Exemplo:

```json
{"ok":true,"data":{"from":"2026-10-01","to":"2026-10-31","balancesByCurrency":{"BRL":"450000"},"incomeMinorByCurrency":{"BRL":"500000"},"expenseMinorByCurrency":{"BRL":"50000"}}}
```

### `GET /v1/reports/categories?from=YYYY-MM-DD&to=YYYY-MM-DD`

Totais de receitas e despesas por categoria e moeda no intervalo, com `currency`, `categoryId`, `categoryName`, `incomeMinor`, `expenseMinor` e `netMinor`. Valores são strings em unidades mínimas. A classificação considera revisões, reembolsos e reversões; compras parceladas são reconhecidas uma única vez na data da compra. Não há conversão entre moedas.

### `GET /v1/reports/spending?from=YYYY-MM-DD&to=YYYY-MM-DD&accountId=<uuid>`

Relatório de gastos em BRL para o intervalo inclusivo pela data da transação. Com `accountId`, inclui a conta e seus cartões vinculados. Sem esse parâmetro, inclui todas as contas e cartões, inclusive cartões sem vínculo.

- `categories` contém `categoryId`, `categoryName` e `amountMinor` líquido de estornos. Um total negativo indica mais estornos do que gastos na categoria durante o período.
- `paymentMethods` contém `method` (`credit`, `debit`, `pix` ou `other`) e `amountMinor` bruto de despesas. A UI divide cada valor pela soma para exibir percentuais.

Valores são strings em centavos. Compras parceladas entram uma vez pelo valor integral. Transferências, pagamentos de fatura e transações canceladas ficam fora das despesas.

### `GET /v1/reports/trends?from=YYYY-MM-DD&to=YYYY-MM-DD`

Um item por mês civil no intervalo inclusivo, com limite de 24 meses. Intervalos maiores ou datas inválidas retornam `400`.

- `from` e `to` são os limites do mês dentro do intervalo solicitado.
- `categories` tem o mesmo formato e as mesmas regras de `GET /v1/reports/categories`, aplicadas ao mês.
- `investments` aparece quando há contas de investimento. `knownFinancialWealthMinor` é o patrimônio conhecido em `to` e `investedMinor` soma as aplicações estratégicas e da reserva pela última posição registrada até essa data. `incomplete` indica posições ausentes ou parciais. `contributionMinor` e `cashReturnMinor` são as transferências para corretoras e de volta ao banco no mês. `realizedMinor` é o resultado realizado e já contém os rendimentos de `incomeMinor`.

### `GET /v1/reports/daily-spending?from=YYYY-MM-DD&to=YYYY-MM-DD`

Despesas líquidas em BRL por data da transação no intervalo inclusivo. Cada item tem `date` e `expenseMinor`. Dias sem despesas são omitidos e um dia com mais estornos do que gastos tem valor negativo. A soma dos dias é igual à despesa de `GET /v1/reports/summary` no mesmo intervalo.

Os dois endpoints são somente leitura e ainda não têm ferramenta MCP correspondente.

## Escritas e preview

Todas as escritas exigem sessão + CSRF ou bearer MCP e um cabeçalho `Idempotency-Key` com 1–200 caracteres. Reutilizar uma chave com o mesmo payload devolve o mesmo resultado; usar a chave para outro payload retorna `409 IDEMPOTENCY_CONFLICT`. O preview é somente leitura e não exige chave de idempotência.

Metadados de transação podem incluir `occurredOn`, `postedOn` (opcional/null), `description`, `counterpartyName` (opcional/null), `notes` (opcional/null), `source` (`manual`, `hermes` ou `import`) e `reviewStatus` (`confirmed` ou `needs_review`). Dinheiro deve ser enviado como string inteira em unidades mínimas; números JSON são recusados pelos schemas.

### `POST /v1/institutions`

Schema de entrada `createInstitutionSchema`; exemplo:

```json
{"name":"Banco Exemplo"}
```

Retorna `{ "id": "<uuid>" }`.

### `POST /v1/accounts`

Para cartões, o saldo inicial negativo deve conter somente a dívida da fatura do
ciclo vigente na data de abertura. A criação registra a fatura com a respectiva
dívida, mesmo sem compras.

Schema `createAccountSchema`. Para conta corrente, poupança ou dinheiro, envie nome, tipo (`checking`, `savings`, `cash`), moeda BRL, `openingBalanceMinor` string, `openingDate` e `institutionId` UUID ou `null`. Para cartão, use `type:"credit_card"` e `cardSettings` com `creditLimitMinor` string ou `null`, `closingDay`, `dueDay`, `billingTimezone` e `billingMode` (`manual` ou `automatic`). O campo opcional `cardSettings.reportingAccountId` aceita o UUID de uma conta corrente ou poupança ativa, ou `null`. Conta e configuração do cartão são criadas atomicamente pelo domínio.

```json
{"name":"Conta principal","type":"checking","currency":"BRL","openingBalanceMinor":"0","openingDate":"2026-10-25","institutionId":null}
```

Para uma corretora, envie `type: "investment"` e `institutionId` obrigatório. `openingBalanceMinor` é o caixa na data de abertura. O campo opcional `openingInvestments` é um objeto com uma string positiva em centavos por classe de abertura cadastrada. As chaves aceitas são `fixed_income`, `stocks`, `real_estate_funds` e `crypto`. `GET /v1/accounts` devolve esses valores com `openingDate` e o caixa em `balanceMinor`.

### `POST /v1/categories`

Schema `createCategorySchema`:

```json
{"name":"Mercado","type":"expense","parentId":null}
```

### `POST /v1/cards/configuration`

Atualiza de forma idempotente as configurações de cartão existente. Use o schema `creditCardSettingsSchema` e informe `accountId`, `creditLimitMinor` (string ou `null`), `closingDay`, `dueDay`, `billingTimezone` e `billingMode`. Envie `reportingAccountId` para trocar o vínculo usado nos relatórios ou `null` para removê-lo. Omitir o campo preserva o vínculo atual. A gravação ocorre por `FinanceService.configureCard`.

```json
{"accountId":"<uuid-do-cartao>","creditLimitMinor":"500000","closingDay":20,"dueDay":28,"billingTimezone":"America/Sao_Paulo","billingMode":"manual"}
```

### `POST /v1/transactions/income`

Schema `createIncomeSchema`. Campos próprios: `accountId`, `amountMinor` positivo como string e `categoryId` UUID ou `null`, além dos metadados.

### `POST /v1/transactions/expense`

Schema `createExpenseSchema`. Campos próprios: `accountId`, `amountMinor` positivo, `paymentMethod` (`pix`, `debit`, `cash`, `other`, etc.) e `allocations`. Cada alocação tem `categoryId` (ou `null`) e `amountMinor` positivo; a soma deve ser igual ao valor total. O domínio aplica o sinal de despesa.

### `POST /v1/transactions/transfer`

Schema `createTransferSchema`; `fromAccountId`, `toAccountId` e `amountMinor` positivo. O domínio exige contas distintas da mesma moeda e não classifica a operação como receita/despesa.

### `POST /v1/transactions/credit-purchase`

Schema `createCreditPurchaseSchema`; campos próprios: `cardAccountId`, `totalAmountMinor`, `installmentCount` (1–120), `allocations` positivas que somam o total e metadados. A compra reconhece o passivo total uma vez; o domínio cria parcelas exatas e vincula-as a faturas.

### `POST /v1/transactions/cashback`

Schema `createCashbackSchema`; `accountId`, `amountMinor`, `categoryId` (UUID ou null), `cardStatementId` opcional. Cashback em cartão precisa indicar a fatura.

### `POST /v1/transactions/refund`

Schema `createRefundSchema`; `originalTransactionId`, `accountId` e `amountMinor`. O domínio valida vínculo e limite ainda reembolsável e reduz as alocações originais.

### `POST /v1/statements/payment`

Schema `payStatementSchema`; `statementId`, `fromAccountId`, `amountMinor` positivo e metadados. Registra transferência para o cartão, sem nova despesa; pagamento parcial deixa o restante na fatura.

### `POST /v1/statements/opening-debt`

Vincula uma única vez a parte ainda pendente da dívida de abertura de um cartão
existente. Envie `cardAccountId`, `amountMinor` como valor positivo em centavos e
`confirmsOutstandingDebt: true` após confirmar que o valor permanece pendente e
não está em outra fatura. `statementId` seleciona uma fatura aberta do cartão. Se
omitido, usa a fatura aberta com lançamentos mais antiga cujo ciclo já começou.
Na ausência dela, usa ou cria a fatura do ciclo vigente no fuso do cartão. O valor não pode
exceder a dívida original cadastrada. Retorna `200` com `{ id }` da fatura e exige
`Idempotency-Key`. Nenhuma movimentação ou despesa é criada.

Para corrigir um vínculo isolado, envie `sourceStatementId`, o `statementId`
de uma fatura aberta anterior do mesmo cartão com lançamentos e o mesmo
`amountMinor` vinculado. A confirmação autoriza mover o valor inteiro da
fatura de origem, que deve estar aberta e sem itens ou pagamentos.

Para corrigir explicitamente o vínculo, inclua `reason` (1 a 500 caracteres),
`sourceStatementId` e `statementId`. A origem continua aberta e pode conter
compras. A fatura de destino pode estar aberta ou fechada, inclusive se o ciclo
fechou antes da abertura do cartão no Marvin. As duas faturas precisam existir,
pertencer ao mesmo cartão e estar sem pagamentos. O motivo, o valor, os IDs e
a data da correção ficam no resultado persistido da chave de idempotência.
A resposta mantém o formato `{ id }`.

### `POST /v1/statements/close`

Entrada `{"statementId":"<uuid>"}`. Fecha uma fatura aberta por `FinanceService.closeStatement`. A resposta contém `data.value` (`cardStatementSchema`) e `data.replayed`.

### `POST /v1/transactions/preview`

Schema `previewTransactionSchema`, uma união discriminada pelo campo `operation`: `income`, `expense`, `transfer`, `credit_purchase`, `cashback`, `refund` ou `statement_payment`. O restante segue o schema da escrita correspondente. A API chama `FinanceService.previewTransaction`, que valida referências, sinal, categorias, moeda, saldo/fatura e calendário de parcelas usando o port do domínio. O serviço faz apenas leituras dentro da transação; não cria lançamentos, parcelas, pagamentos, faturas nem claims de idempotência.

Exemplo de compra em 3 vezes:

```json
{
  "operation":"credit_purchase",
  "cardAccountId":"<uuid-do-cartao>",
  "totalAmountMinor":"100000",
  "installmentCount":3,
  "allocations":[{"categoryId":"<uuid-da-categoria>","amountMinor":"100000"}],
  "occurredOn":"2026-10-25",
  "description":"Monitor",
  "source":"hermes",
  "reviewStatus":"confirmed"
}
```

A resposta é validada por `previewTransactionResponseEnvelopeSchema`. Exemplo abreviado:

```json
{
  "ok":true,
  "data":{
    "operation":"credit_purchase",
    "kind":"expense",
    "entries":[{"accountId":"<uuid-do-cartao>","amountMinor":"-100000"}],
    "allocations":[{"categoryId":"<uuid-da-categoria>","amountMinor":"-100000"}],
    "installments":[
      {"number":1,"amountMinor":"33333","closingOn":"2026-11-20","dueOn":"2026-11-28"},
      {"number":2,"amountMinor":"33333","closingOn":"2026-12-20","dueOn":"2026-12-28"},
      {"number":3,"amountMinor":"33334","closingOn":"2027-01-20","dueOn":"2027-01-28"}
    ]
  }
}
```

Datas e valores do exemplo dependem das configurações do cartão; o servidor é a autoridade. O preview não reserva limite nem garante que o estado permaneça igual até uma escrita posterior.

### Previsões avulsas de despesa

Previsões não são parcelas de fatura e não alteram saldo, movimentações nem relatórios realizados. A consulta retorna estados projetados, realizados e cancelados; o período se refere a `expectedOn`.

#### `GET /v1/expense-forecasts?from=YYYY-MM-DD&to=YYYY-MM-DD&currency=BRL`

`from` e `to` são obrigatórios e inclusivos; `currency` é opcional e deve ser um código ISO 4217 em maiúsculas. Resposta validada por `expenseForecastResponseSchema`:

```json
{"ok":true,"data":[{"id":"<uuid>","accountId":"<uuid>","expectedOn":"2026-11-05","amountMinor":"12000","categoryId":null,"description":"Internet","currency":"BRL","status":"projected","realizedTransactionId":null,"createdAt":"2026-10-25T12:00:00.000Z"}]}
```

#### `POST /v1/expense-forecasts`

Exige `Idempotency-Key`. Schema `createExpenseForecastSchema`:

```json
{"accountId":"<uuid-de-conta-sem-cartao>","expectedOn":"2026-11-05","amountMinor":"12000","categoryId":null,"description":"Internet"}
```

Responde `201` com `{ "value": <expenseForecast>, "replayed": false }` dentro do envelope. A conta, categoria e moeda são validadas pelo domínio.

#### `POST /v1/expense-forecasts/{forecastId}/realize`

Exige `Idempotency-Key`. Schema `realizeExpenseForecastSchema`:

```json
{"occurredOn":"2026-11-05","postedOn":null,"paymentMethod":"debit","source":"manual","reviewStatus":"confirmed"}
```

Responde `201` com previsão atualizada e transação efetiva (`{ "value": { "forecast": ..., "transaction": ... }, "replayed": false }`). A realização e a despesa ocorrem na mesma transação atômica; repetição da mesma chave devolve o resultado gravado.

#### `POST /v1/expense-forecasts/{forecastId}/cancel`

Exige `Idempotency-Key` e corpo `{}`. Responde `200` com a previsão no estado `cancelled`. Só previsões `projected` podem ser canceladas; o registro permanece no histórico.

### Revisão e reversão de lançamentos

#### `POST /v1/transactions/correct`

Exige `Idempotency-Key`. Entrada `correctTransactionSchema`:

```json
{"transactionId":"<uuid>","reason":"Corrigi o nome do estabelecimento","metadata":{"description":"Mercado do bairro"},"allocations":[{"categoryId":"<uuid>","amountMinor":"8500"}]}
```

`metadata` aceita `description`, `counterpartyName`, `notes` e `reviewStatus`; datas, contas e valores não são editáveis por revisão. `allocations` é opcional e deve reconciliar com o valor/classificação original. Ator e origem não são aceitos do cliente: a API registra o username e `manual` para sessão web (`local-user` em revisões anteriores aos espaços) e `hermes`/`hermes` para bearer de serviço. A rota relê o histórico e responde com a transação efetiva em `transactionCorrectionResponseSchema` (`200`). O histórico inclui número, motivo, ator, origem e data das revisões; esta versão não devolve o snapshot antigo dos valores de metadata/categorias.

#### `POST /v1/transactions/reverse`

Exige `Idempotency-Key`. Entrada `reverseTransactionSchema`:

```json
{"transactionId":"<uuid>","occurredOn":"2026-11-06","reason":"Lançamento duplicado"}
```

Opcionalmente, `replacement` aceita uma nova `income`, `expense` ou `transfer`; reversão e substituição são atômicas. A resposta `201` usa `transactionReversedResponseSchema` com `{ "value": { "reversal": ..., "replacement": null }, "replayed": false }`. O serviço só aceita receita, despesa avulsa e transferência em contas sem cartão. Recusa compras no crédito, movimentações vinculadas a faturas/cartões, pagamento de fatura, despesa já reembolsada e lançamento já revertido. Reembolso de compra no crédito continua usando `POST /v1/transactions/refund`.

Consultas de transações retornam a transação efetiva, lista de revisões (motivo/ator/origem/data), `reversalOfTransactionId` e `reversedByTransactionIds`. Reversões são novos lançamentos compensatórios; operações originais permanecem no histórico.

## Segurança e limites desta versão

- `APP_ORIGIN` deve ser a origem HTTPS pública confiável; não inferimos a origem de `Host` ou `X-Forwarded-*`.
- Login recebe até 4 KiB; demais corpos JSON até 64 KiB.
- As respostas públicas da API são validadas pelos contratos de `packages/contracts` antes do envio.
- Não há exclusão de histórico financeiro. Correções só revisam metadata/categorias; alterações de valor/conta exigem reversão e, se necessário, um novo lançamento.

## Leituras e campos derivados

Contas e previsões aceitam somente `BRL`. Relatórios mensais agrupam receita, despesa e saldo por moeda, sem conversão. `GET /v1/reports/monthly-series?from=YYYY-MM-DD&to=YYYY-MM-DD` retorna `{ "ok": true, "data": [...] }`, com um resumo por mês no intervalo inclusivo.

O parâmetro opcional `cycleStartDay` (1 a 31) agrupa a série em ciclos financeiros. O início usa o último dia disponível quando o mês é curto. Cada ciclo termina na véspera do próximo início e a série respeita os limites inclusivos `from` e `to`. O padrão é dia 1.

Leituras de faturas e previsões aceitam `includePending=true|false` opcional para incluir itens pendentes do período na resposta. O status da fatura é derivado dos itens e pagamentos; uma fatura fechada com saldo restante zero é `paid`. Detalhes de conta incluem `creditBalanceMinor`, exposição assinada do cartão, e `canReverse`, indicando se a operação pode ser revertida pelas regras atuais.

### POST `/api/v1/statements/adjustment`

Exige autenticação e `Idempotency-Key`. Corpo: `cardAccountId`, `amountMinor`
positivo em centavos, `confirmsUnrecordedDebt: true`, `occurredOn`, `description`
e demais metadados de transação. `statementId` opcional escolhe uma fatura aberta
do cartão; ausente, resolve o ciclo por `postedOn ?? occurredOn`, criando-o se
necessário. Retorna o envelope de transação criada com `replayed`, HTTP 201.

Acrescenta apenas a diferença ainda não registrada na dívida, classificada como
despesa em `Ajuste de fatura`. Não gera parcelas futuras. Categoria inexistente,
arquivada ou ambígua e fatura fechada causam conflito. Preview usa
`POST /api/v1/transactions/preview` com `operation: "statement_adjustment"` e os
mesmos campos. O saldo inicial não é reescrito.

## Correção de saldo inicial

`POST /api/v1/accounts/opening-balance` exige autenticação e `Idempotency-Key`.
Corpo: `accountId` UUID, `expectedOpeningBalanceMinor` e `openingBalanceMinor`
como strings inteiras assinadas em centavos, `reason` não vazio até 500 caracteres.
Retorna `{ ok: true, data: { id } }`, HTTP 200. Saldo anterior divergente: CONFLICT.
Mesmo key/payload retorna o resultado original; payload divergente é conflito de
idempotência. Altera saldos desde a abertura sem criar movimentações ou itens
de fatura. Dívida de cartão usa valor negativo. Ver ADR 0015.

### Atualização da interface por SSE

`GET /api/events?space=<uuid>` abre um fluxo `text/event-stream` para uma sessão Web válida, com avisos de um único espaço. Sem `space`, vale o espaço próprio; quem não participa recebe `403`. O evento `finance-changed` contém somente `{}` e indica que a interface deve consultar novamente os dados; ele não contém detalhes financeiros e não garante entrega. Ao conectar, o evento `revision` informa a versão atual dos dados do espaço, um valor opaco que muda a cada escrita e a cada reinício da Web. Comentários periódicos mantêm a conexão ativa e revalidam a sessão e a participação. Ao conectar novamente, o cliente deve recarregar os dados, pois não há histórico de eventos. A distribuição é local a um processo Web e não atende múltiplas réplicas sem transporte compartilhado.

## Histórico manual da carteira

- `GET /api/v1/investments/positions?accountId=<uuid>` retorna as posições vigentes de uma conta de investimento da mais recente para a mais antiga, incluindo a referência de abertura quando disponível. O histórico informa `previousOn`, `changeByCategory`, `sharesInTenthsOfPercent` (200 corresponde a 20%) e `totalMinor` (patrimônio em centavos ou `null` quando incompleto).
- `POST /api/v1/investments/positions` recebe `accountId`, `referenceOn` (AAAA-MM-DD), `cashMinor` (caixa do extrato em centavos como texto) e `byCategory` (mapa de centavos como texto por categoria). As chaves aceitas são `fixed_income`, `stocks`, `real_estate_funds` e `crypto`. Use `"0"` para valores zerados e omita os desconhecidos. Retorna `201` e `{ id }` no envelope padrão.
- A escrita exige `Idempotency-Key`. Para corrigir uma posição existente, envie `replacesId` com o ID vigente na mesma conta e data e informe todos os valores da nova versão. Duplicatas de data e correções sobre versões ultrapassadas retornam `409`. A origem é preenchida pela API a partir da autenticação.

## Meu Pluggy

Rotas Web autenticadas em `/api/integrations/pluggy`. Configuração, conexões e fila são de cada pessoa dentro do espaço ativo; as escritas exigem `owner` ou `editor`. Escritas validam sessão, origem e CSRF. As respostas desativam cache HTTP.

| Método e caminho relativo | Operação |
| --- | --- |
| `GET /settings` e `PATCH /settings` | Consultar a configuração, cadastrar ou substituir a credencial, selecionar a data inicial e ativar ou pausar a conferência. A leitura retorna o Client ID e se há uma chave cadastrada. |
| `GET /connections`, `POST /connections`, `PATCH /connections` | Consultar estado da autorização e contas, cadastrar o Item ID copiado do Pluggy Passport e salvar vínculos em uma transação. |
| `PUT /connections`, `DELETE /connections` | Trocar o Item ID (`connectionId`, `itemId`) ou remover a conexão (`connectionId`). Os vínculos de contas são desfeitos. Movimentações e decisões são mantidas. |
| `GET /dashboard?from=…&to=…` | Consultar o extrato da fonte Pluggy, com cobertura, data da fonte e resumo identificado. O servidor usa cache efêmero. |
| `POST /sync` | Disparar a conferência manual, com `requestId` UUID. |
| `GET /review`, `POST /review/preview`, `POST /review` | Consultar pendências, criar preview e confirmar o preview por ID. A confirmação requer `Idempotency-Key`. |

O `PATCH /connections` aceita uma lista de alterações com `connectionId`, `externalAccountId` e `accountId`, ou um único objeto com os mesmos campos. Use `accountId: null` para desassociar. Se houver conflito de vínculo, nenhuma alteração do lote é aplicada.

O estado da conexão é `active`, `attention` (atualização em andamento ou incompleta), `expired`, `unauthorized` (Client Secret inválido ou vencido), `unverified` (a Pluggy não confirmou que é um banco real) ou `unavailable`. `hasLinks` informa se a conexão tem contas vinculadas, mesmo quando as contas não puderam ser lidas. Cada conta traz em `unreadable` as movimentações que o Marvin não conseguiu interpretar.

Para uma compra no cartão que não corresponde ao banco, use `action: "refund"` com o `transactionId` vinculado ou candidato. O preview mostra o estorno integral. Se a compra já corresponde a outra movimentação, `impact` é `null` e só o vínculo é desfeito. Uma compra que já tem estorno no Marvin é recusada. A confirmação grava o estorno e devolve a movimentação para revisão, ou a encerra se o banco a retirou.

Cada pendência traz `linkedTransactionId`, quando já há lançamento vinculado, e `removedAt`, quando o banco deixou de informar a movimentação. A situação `open_bill` indica compra em fatura aberta. No preview, `action: "create"` retorna `409` se houver lançamento correspondente livre. Depois que a pessoa confirmar que é outra movimentação, envie em `separateFrom` os IDs dos lançamentos que ela viu. Qualquer outro lançamento correspondente continua bloqueando.

O extrato inclui `category` quando fornecida pela Pluggy. O campo `overview` traz saldos informados, totais do período, evolução diária e despesas por categoria. Os totais usam movimentações identificadas e efetivadas, inclusive compras em fatura aberta, excluem transferências e pagamentos de fatura e mantêm as categorias do provedor. O saldo vem da última coleta da conta.

As rotas privadas `POST /api/v1/pluggy/sync` (cron) e `GET/POST /api/v1/pluggy/agent` (fila e contexto por MCP) usam credenciais de serviço distintas. A resposta das duas trata só do espaço do serviço. A rota do cron também inicia, em segundo plano, a leitura das demais pessoas com conciliação ativa, uma por vez. O contexto não executa lançamentos. O extrato externo nunca modifica saldos ou faturas no Marvin.

`POST /api/webhooks/pluggy` recebe avisos da Pluggy e é a única rota que pode ficar pública. Exige a chave em `?token=` e corpo de até 64 KB. As respostas não têm conteúdo: `200` para aviso aceito ou ignorado, `400` ou `413` para corpo inválido, `401` para chave recusada, `404` sem `PLUGGY_WEBHOOK_TOKEN` válido e `503` em falha temporária. Só `item/updated` de uma conexão cadastrada, com a conciliação ativa, inicia a conferência de quem a cadastrou, em qualquer espaço em que a pessoa possa gravar. Há no mínimo cinco minutos entre duas conferências da mesma pessoa no mesmo espaço. Consulte [Webhook da Pluggy](pluggy-webhook.md).

### Reserva de emergência

- `POST /api/v1/accounts` aceita `openingReserveByCategory` como parcela dos totais em `openingInvestments`. Ambos são mapas de centavos positivos por classe. O caixa fica separado. A reserva gera uma posição na data de abertura, na mesma transação.
- `POST /api/v1/investments/positions/reclassify` exige `Idempotency-Key`, `accountId`, `referenceOn`, `expectedPositionId` (UUID da última posição ou null na abertura sem ID), `category`, `amountMinor` positivo em centavos como texto, `fromPurpose` e `toPurpose` distintos entre `strategic` e `reserve`. Aceita `liquidity` como texto ao destinar à reserva. Retorna 201 com o novo `id`. Saldo insuficiente retorna 422. Versão obsoleta, lotes existentes ou necessidade de confirmar principal ou saldo retornam 409.
- Ao corrigir uma posição com `usesOpeningCash: true`, envie esse campo explicitamente. Use `true` com a data, o caixa inicial atualizado e os totais originais por classe ou `false` para registrar um extrato confirmado. A omissão nessa correção retorna 409. Ao aumentar uma reserva existente, um prazo diferente ou novo para saldo de liquidez desconhecida exige correção da posição completa.
- Em `investments`, `checkingCashMinor` inclui apenas contas correntes até o fim do período. Já `bankCashMinor` inclui também a poupança. Os dois saldos se sobrepõem.
- O resumo traz `accounts[].positionId` quando há posição agregada sem lotes e `knownFinancialWealthMinor` mesmo com carteira parcial. Consulte `portfolio.incomplete` para sinalizar a parcialidade. O histórico inclui `knownTotalMinor`. Os campos `financialWealthMinor` e `totalMinor` continuam nulos nas posições incompletas.

- `GET /api/v1/reports/summary` inclui em `investments` o patrimônio `financialWealthMinor`, o consolidado `portfolio` e `accounts[].portfolio` por conta na última posição até `to`. Filtre por `strategic` ou `reserve` para consultar `amountMinor`, `byCategory` e `gainMinor`. Se já existir configuração da reserva, o resumo inclui `investments.reserve.settings` mesmo sem corretoras cadastradas. Confira `incomplete`, `liquidity` e a data `accounts[].referenceOn`. O campo `investments.reserve` contém `settings`, `progressBasisPoints` (7500 = 75%), `monthlyEssentialMinor`, `coverageHundredths` (600 = 6 meses) e intervalo de despesas com fim exclusivo. Indicadores indisponíveis usam null.
- `POST /api/v1/investments/reserve` substitui a configuração com `{"goalMinor":"4000000","essentialCategoryIds":[],"version":null}`. Envie o UUID da versão vigente após a primeira gravação. Para meta dinâmica use `"goalMinor":null,"goalMonths":6`. Meta nula sem meses remove o alvo. O resumo traz `reserve.targetMinor` em centavos ou nulo sem alvo calculável. Requer Idempotency-Key e retorna 201 com o novo id.
- `POST /api/v1/investments/positions` aceita, por exemplo, `"purpose":{"reserveByCategory":{"fixed_income":"3000000"},"liquidity":{"fixed_income":"diária"},"reserveGainMinor":"50000"}`. Informe em `byCategory` apenas a carteira de longo prazo, identificada como `strategic` nos campos. A reserva é adicional e pode ter uma classe própria. Para zerar, envie `reserveByCategory` vazio. Após classificação, confirme a finalidade nas próximas posições. Informe ganhos acumulados assinados em `reserveGainMinor` e `strategicGainMinor` ou principal líquido em `reserveNetPrincipalMinor` e `strategicNetPrincipalMinor` com todas as classes preenchidas. No histórico, `sharesInTenthsOfPercent` usa a soma positiva das classes informadas da carteira de longo prazo mesmo quando `totalMinor` é nulo e `changeByCategory` continua medindo a variação da carteira de longo prazo por classe.

## Ativos e lotes

- `GET /api/v1/investments/assets` lista ativos. `POST` na mesma rota cadastra `name`, `type`, `category`, `issuerId` (obrigatório em renda fixa) e opcionais `code`, `series`, `coupon`.
- `GET /api/v1/investments/lots?accountId=<uuid>` retorna versão, lotes, histórico, saldo sem detalhamento, caixa, disponibilidade imediata e aportes vinculáveis.
- `POST /api/v1/investments/lots/preview` simula o comando sem gravar. Retorna variação de caixa, aporte, custo liberado, resultado bruto e líquido e rateios.
- `POST /api/v1/investments/lots` grava o mesmo comando. As duas rotas de gravação exigem `Idempotency-Key` e retornam 201 com o ID. Após conflito de versão, consulte novamente e refaça a simulação.

Exemplo de compra com caixa disponível, com IDs fictícios e totais em centavos.

```json
{
  "accountId": "79936644-2422-4a14-b0dd-56f97d66d252",
  "version": 0, "on": "2026-01-12", "reference": "Nota de compra",
  "action": {
    "kind": "buy", "assetId": "912c5dc7-8538-42b3-ae01-3c899b0bd95c",
    "purpose": "strategic", "contractedOn": "2026-01-12",
    "quantity": "10", "unitPrice": "1000", "amountMinor": "1000000", "feeMinor": "0",
    "liquidity": "No vencimento", "immediate": false,
    "terms": { "mode": "ipca_plus", "rate": "7", "startsOn": "2026-01-12",
      "maturityOn": "2030-01-12", "convention": "252 dias úteis", "payments": "No vencimento" }
  }
}
```

Use `bankId` para novo aporte ou `transferId` para vincular um existente. Para a reserva, use `purpose: "reserve"`. O primeiro comando fixa o corte descrito no modelo §24. Na versão zero, envie em `action.basePositionId` o ID retornado em `basePositionId` pela consulta dos lotes, se houver. Uma substituição do extrato invalida o comando. Se `reconciliation.debitMinor` for positivo e o usuário confirmar que a diferença inteira corresponde a aportes já aplicados, envie o mesmo valor em `action.reconcileDebitMinor` na primeira ação `opening`. O débito aparece em `cashMinor` na simulação. Uma diferença negativa exige conferência dos lançamentos. Nos extratos, `locked: true` indica somente leitura. No resumo, `referenceOn` indica a última avaliação das posições vigentes e `lastOperationOn` a última operação por lote. `opening` consome saldo anterior por `valueMinor`. `valuation` recebe preço unitário em reais ou valor total e a decisão `useForWealth`. `terms` corrige condições com motivo. `reclassify` move quantidade entre finalidades. `payment` exige principal amortizado e saldo após pagamento. `exit` exige lotes, quantidades e brutos individuais. Consulte o [contrato completo](../packages/contracts/src/investment-lots.ts).

## Espaços financeiros

Rotas exclusivas da sessão Web em `/api/spaces`. Bearers recebem `403`. Escritas validam origem e CSRF e não usam `Idempotency-Key`. As respostas não são armazenáveis em cache. Contratos em `packages/contracts/src/spaces.ts`; papéis e regras no [ADR 0027](adr/0027-financial-spaces.md).

| Método e caminho | Quem pode | Operação |
| --- | --- | --- |
| `GET /spaces` | Usuário autenticado | `spaces` com `id`, `name`, `owner`, `role`, `memberCount` e `isDefault`, e `invitations` recebidos e válidos. |
| `POST /spaces` | Usuário autenticado | Cria um espaço com `{ "name" }` e as categorias básicas. Retorna `id`. Limite de 20 por administrador. |
| `PATCH /spaces/:spaceId` | `owner` | Altera `{ "name" }`. |
| `GET /spaces/:spaceId/members` | Participante | `viewerId`, `members` e, para `owner`, `invitations` pendentes. |
| `PATCH /spaces/:spaceId/members/:memberId` | `owner` | Altera `{ "role" }` para `editor` ou `viewer`. |
| `DELETE /spaces/:spaceId/members/:memberId` | `owner` ou a própria pessoa | Remove o acesso e os convites pendentes da pessoa. O administrador não pode sair. |
| `POST /spaces/:spaceId/invitations` | `owner` | Convida `{ "username", "role" }` por sete dias. Repetir substitui o convite. A resposta não informa se o usuário existe. |
| `DELETE /spaces/:spaceId/invitations/:invitationId` | `owner` | Cancela um convite. |
| `POST /spaces/invitations/:invitationId` | Pessoa convidada | Responde com `{ "accept": true }` ou `false`. |
