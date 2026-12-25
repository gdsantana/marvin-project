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
- **Primeira carga na página.** O layout das telas lê a sessão e responde às mesmas rotas no servidor, e o HTML já chega preenchido. Cada componente começa com a resposta como estado e não a pede de novo. O que não for usado em 5 segundos, ou até a primeira mudança nos dados, é descartado, e depois disso tudo vem da API. Sem sessão válida, em caso de falha ou se a leitura passar de 1,5 s, a página carrega pela API. Com período no link, só a sessão vem na página. A página é dinâmica e enviada com `no-store`. Um middleware informa o endereço ao layout, que não o recebe do Next.js.
- **Leituras enviadas juntas.** `createDatabase` liga o modo `pipeline` do `pg` (8.23 ou mais novo). As consultas independentes de um mesmo snapshot vão juntas ao banco, sem uma ida e volta para cada uma. Se uma falhar, a transação inteira é desfeita.
- **JavaScript por tela.** Início, Relatórios, Investimentos e os formulários ficam em blocos próprios. Os schemas do `@finance/contracts` levam cerca de 20 ms para montar no navegador e só carregam na primeira requisição. O que a tela precisa para abrir vem de `@finance/contracts/panel`. Há um bloco por tela, não por gráfico, porque o React segura cada bloco aninhado por 300 ms.
- **MCP.** `get_financial_overview` abre a análise com uma chamada. Sem período, a API aplica o mês ou ciclo do painel, e a série segue os mesmos ciclos do resumo. Com `includeTransactions`, os lançamentos compactos vêm do mesmo snapshot. `get_transactions` aceita `limit` e `detail: "compact"`. O catálogo de ferramentas é convertido uma vez por processo e omite a expressão regular de ids e datas, já descrita por `format`. A validação no servidor não muda.
- **SSE.** A página traz a versão dos dados que leu, um contador do processo Web. A primeira conexão informa a versão atual, e a tela só recarrega se elas forem diferentes. Reconexões sempre recarregam, pois um evento pode ter sido perdido.

## Alternativas descartadas

- **Buscar os dados só no navegador:** a requisição espera o React iniciar, cerca de 150 ms, mais do que a própria leitura.
- **Trocar a biblioteca de gráficos:** com gráficos de custo zero, a soma das telas prontas cairia só de 1.150 para 977 ms.
- **Consultas preparadas no PostgreSQL:** economizariam menos de 1 ms por análise, com risco de planos ruins.
- **Cache em memória:** exigiria invalidação a cada escrita e poderia misturar dados quando houver espaços financeiros.
- **Saldo gravado em coluna:** contraria a regra de saldo derivado das movimentações.
- **Novos índices:** as consultas da visão geral ficam abaixo de 2 ms cada com os existentes. Não há migration nesta mudança.

## Consequências

- As telas deixam de ser estáticas, e cada abertura consulta o banco no servidor.
- Os pools da Web desistem de conectar ao banco após 5 segundos.
- O HTML contém dados financeiros e o token CSRF da própria sessão. Não deve passar por cache compartilhado.
- Com espaços financeiros (PR #72), a primeira carga precisa usar o espaço escolhido.
- O formulário de reembolso carrega o histórico completo ao abrir, e só ele.
- Uma falha na rota combinada afeta a tela inteira, sem resultado parcial por bloco.
- `reports/categories` e as rotas derivadas dela agora seguem a ordem dos lançamentos. Antes a ordem não era garantida.
- Implementações de `TransactionContext` precisam oferecer as novas portas. O repositório em memória foi atualizado.

Regras para novas mudanças e limites verificados em [performance.md](../performance.md). Medições e método em [verification.md](../verification.md#2026-12-25--desempenho-do-painel-e-do-mcp).
