# ADR 0023 — Leituras em lote e rotas combinadas

## Status

Proposto em 25/12/2026, para revisão no pull request.

## Contexto

O [ADR 0010](0010-platform-consistency-and-brl.md) previa rever a leitura integral do histórico quando medições justificassem. Com 1.741 lançamentos e 62 faturas fictícias, a medição mostrou:

- O histórico fazia cerca de cinco consultas SQL por lançamento, e a lista de faturas abria uma transação por fatura.
- O Início baixava o histórico inteiro, 1,3 MB, para mostrar oito lançamentos.
- Cada tela fazia de 6 a 14 requisições, e todas se repetiam quando o SSE conectava.
- Cada relatório relia todas as movimentações, qualquer que fosse o período.
- Uma análise pelo MCP exigia oito ferramentas em sequência.

## Decisão

- **Portas em lote.** O domínio pede conjuntos (`history.load`, `statements.totals`, `statements.details`, `accounts.balances`), e o número de consultas não depende da quantidade de linhas. Um teste de integração verifica isso.
- **Relatórios limitados ao período.** `reporting.load({ from, to })` traz os lançamentos do período. Para os saldos, o banco soma as movimentações anteriores por conta. Contas de investimento mantêm o valor por dia, porque o cálculo do patrimônio depende da data de cada posição.
- **Snapshot somente leitura.** Leituras usam `REPEATABLE READ READ ONLY`. A consistência é a mesma do ADR 0010, sem repetição por conflito e sem atrapalhar escritas. Escritas continuam `SERIALIZABLE`.
- **Rotas combinadas.** `v1/workspace`, `v1/reports/dashboard`, `v1/reports/details` e `v1/overview` respondem por tela ou por análise, num único snapshot. As rotas individuais permanecem com o mesmo contrato.
- **MCP.** `get_financial_overview` abre a análise com uma chamada. `get_transactions` aceita `limit` e `detail: "compact"`. O catálogo de ferramentas é convertido uma vez por processo e omite a expressão regular de ids e datas, já descrita por `format`. A validação no servidor não muda.
- **SSE.** A primeira conexão não recarrega a tela, exceto se demorar mais de dois segundos. Reconexões recarregam, pois um evento pode ter sido perdido.

## Alternativas descartadas

- **Cache em memória:** exigiria invalidação a cada escrita e poderia misturar dados quando houver espaços financeiros.
- **Saldo gravado em coluna:** contraria a regra de saldo derivado das movimentações.
- **Novos índices:** as consultas da visão geral ficam abaixo de 2 ms cada com os existentes. Não há migration nesta mudança.

## Consequências

- O formulário de reembolso carrega o histórico completo ao abrir, e só ele.
- Uma falha na rota combinada afeta a tela inteira, sem resultado parcial por bloco.
- `reports/categories` e as rotas derivadas dela agora seguem a ordem dos lançamentos. Antes a ordem não era garantida.
- Implementações de `TransactionContext` precisam oferecer as novas portas. O repositório em memória foi atualizado.

Medições e método em [verification.md](../verification.md#2026-12-25--desempenho-do-painel-e-do-mcp).
