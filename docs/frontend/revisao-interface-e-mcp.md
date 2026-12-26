# Revisão da interface e da paridade com o MCP

Revisão feita em 25/12/2026. Cobre as oito telas da Web em 390 px e 1440 px e todas as ferramentas de `apps/mcp`. Não altera regras financeiras, schema nem migrations. A API ganhou filtros opcionais em transações e a leitura das preferências do painel.

## Referências

Os sites de produto estavam bloqueados pela rede do ambiente. As referências marcadas com † foram lidas só no trecho devolvido pela busca, sem abrir a página. Nenhuma tela de concorrente foi inspecionada diretamente.

| Produto | O que mostra primeiro | O que aproveitamos |
| --- | --- | --- |
| [Organizze](https://ajuda.organizze.com.br/hc/pt-br/sections/6106034604947-Vis%C3%A3o-geral) † | Saldo geral, contas a pagar e a receber, maiores gastos do mês, cartões com fatura e limite | Maiores gastos em ordem; cartão com fatura e limite |
| [Mobills](https://blog.mobills.com.br/saldo-no-mobills/) † | Saldo atual separado do previsto; despesa pendente ou efetivada | "Despesas previstas", "Pendentes" e "Marcar como paga" |
| [Copilot Money](https://help.copilot.money/en/articles/6045480-dashboard-tab-overview) † | Quanto ainda pode gastar, itens a revisar, próximos vencimentos, resultado do mês | O início responde "o que vence e o que mudou" |
| [Monarch](https://help.monarch.com/hc/en-us/articles/360058127551-Customize-Your-Dashboard) † | Blocos configuráveis de orçamento e patrimônio | Nada nesta entrega |
| [Actual Budget](https://actualbudget.org/docs/reports/) † | Patrimônio, fluxo de caixa e análise de gastos em relatórios | Análise detalhada fica em Relatórios; o Início mostra só evolução e gastos por categoria |

Sobre padrões de interface genérica gerada por IA: [60 signs of AI slop](https://supercharge.design/blog/60-signs-of-ai-slop-in-ui-design) †, [Spot the slop](https://world.hey.com/kostac/spot-the-slop-a-ui-designer-s-guide-to-fixing-ai-defaults-4c448c9c) † e a lista do pacote npm `pixelslop` 0.3.8, da qual lemos títulos e primeiras linhas.

## Critério

Um bom painel financeiro responde, nesta ordem: quanto tenho, como o dinheiro evoluiu e para onde foi, o que preciso pagar e o que mudou. Tratamos como excesso todo elemento que ocupa espaço sem ajudar a responder.

## O que foi encontrado e corrigido

| Problema | Correção |
| --- | --- |
| Faturas e movimentações ficavam bem abaixo no Início | Ordem: resumo, gráficos, faturas a pagar, saldos, movimentações, investimentos. A primeira versão desta revisão pôs os gráficos depois das movimentações; eles voltaram para logo abaixo do resumo porque são a informação mais útil para quem usa o painel |
| "Total a pagar" somava sete faturas, até abril | Lista as faturas fechadas ou vencidas e a próxima aberta de cada cartão; as demais viram uma linha separada, fora do total |
| Três roscas na mesma tela, com verde e vermelho também usados em categorias | Categorias viraram lista ordenada por valor. Verde e vermelho ficaram para receita, despesa e estados |
| Paleta de categorias falhava na checagem de daltonismo | Quatro cores novas, aprovadas no validador para o fundo `#121215` |
| Fonte monoespaçada em todo valor | Geist com algarismos tabulares; dependência JetBrains Mono removida |
| Mesmo ícone de carteira em todas as linhas e ícones decorativos em Investimentos | Removidos |
| "Confirmado" em toda transação | Só aparece "Precisa revisar", quando há algo a fazer |
| Transferência exibida com dois valores | Um valor neutro e "Origem → Destino" |
| Cabeçalho da tabela de transações desalinhado das linhas | Mesma grade de colunas nos dois |
| No celular, "Detalhes do lançamento" repetido em cada cartão | A linha inteira abre os detalhes; com os dados da demo, a tela caiu de 2157 para 1506 px |
| "BRL 100,00" e "R$ 100,00" conforme a tela | Sempre `R$` |
| Precisão falsa: "47,32%", "2,88 de 6 meses" | Uma casa decimal |
| Eixo do gráfico com valores quebrados | Marcas redondas, sempre incluindo zero |
| "Salário R$ 0,00" entre as despesas | Categorias sem despesa não entram na lista |
| "Fechar fatura" em todas as faturas futuras, sem haver reabertura | Botão só na fatura corrente de cada cartão; as outras seguem em **Outras operações** |
| Contas todas chamadas "Conta"; tela de cartões quase vazia | Tipo e instituição da conta; cartão com próxima fatura, dívida, limite e uso |
| Textos técnicos, como "a mesma chave de idempotência será reutilizada" | "Tente novamente. O registro não será duplicado." |
| "Previsões avulsas", "Projetadas", "Realizar" | "Despesas previstas", "Pendentes", "Marcar como paga" |
| `id` repetido nas listas de celular e desktop: "Ver lançamento" não rolava até a linha no desktop | Um só mecanismo leva à linha visível |
| Demo chamava a API da Pluggy e mostrava erro em Configurações | A demo não consulta nem mostra a Pluggy |

## Antes e depois

Capturas da demo, com dados fictícios.

### Início

| Antes | Depois |
| --- | --- |
| ![Início antes: gráficos no topo e faturas no fim](../screenshots/revisao-interface/antes-home-desktop.webp) | ![Início depois: gráficos logo abaixo do resumo, seguidos de faturas, saldos e movimentações](../screenshots/revisao-interface/depois-home-desktop.webp) |

### Celular

| Início, antes | Início, depois | Transações, antes | Transações, depois |
| --- | --- | --- | --- |
| ![Início no celular antes](../screenshots/revisao-interface/antes-home-mobile.webp) | ![Início no celular depois](../screenshots/revisao-interface/depois-home-mobile.webp) | ![Transações no celular antes](../screenshots/revisao-interface/antes-entries-mobile.webp) | ![Transações no celular depois](../screenshots/revisao-interface/depois-entries-mobile.webp) |

### Transações e Faturas

| Antes | Depois |
| --- | --- |
| ![Transações antes](../screenshots/revisao-interface/antes-entries-desktop.webp) | ![Transações depois](../screenshots/revisao-interface/depois-entries-desktop.webp) |
| ![Faturas antes](../screenshots/revisao-interface/antes-statements-desktop.webp) | ![Faturas depois](../screenshots/revisao-interface/depois-statements-desktop.webp) |

### Investimentos e Relatórios, depois

![Investimentos depois](../screenshots/revisao-interface/depois-investments-desktop.webp)

![Relatórios depois](../screenshots/revisao-interface/depois-reports-desktop.webp)

## Paridade entre Web e MCP

| Ação na Web | MCP |
| --- | --- |
| Criar instituição, conta, cartão e categoria; configurar cartão | Sim |
| Receita, despesa, transferência, compra no crédito, cashback, reembolso | Sim |
| Prévia, correção e cancelamento de lançamento | Sim |
| Ajustar, fechar e pagar fatura; corrigir saldo inicial; vincular dívida inicial | Sim |
| Despesas previstas: criar, marcar como paga, cancelar | Sim |
| Investimentos: ativos, compras, vendas, posições, reclassificação, reserva | Sim |
| Resumo e série mensal | Sim |
| Relatório por categoria | **Novo:** `get_category_report` |
| Gastos por meio de pagamento e por conta | **Novo:** `get_spending_report` |
| Série por ciclo financeiro | **Novo:** `cycleStartDay` em `get_monthly_series` |
| Faturas que aceitam a dívida inicial | **Novo:** `includeOpeningDebtTargets` em `get_statements` |
| Pluggy: pendências e contexto da revisão | Sim, só leitura e proposta |
| Pluggy: aprovar revisão | Não, por decisão do [ADR 0019](../adr/0019-meu-pluggy-open-finance.md) |
| Pluggy: credenciais, conexões, vínculos, sincronização, painel do extrato | Não |
| Confirmar que um possível duplicado da Pluggy é outro lançamento | Não; o MCP explica que nada foi gravado e orienta usar a Web |
| Buscar transações por conta, categoria e texto | **Novo:** `accountId`, `categoryId` e `search` em `get_transactions` |
| Ver as preferências do painel (dia e modo do ciclo) | **Novo:** `get_dashboard_preferences` |
| Alterar as preferências do painel | Não; só na sessão Web |
| Entrar e sair | Não se aplica |

Não há escrita financeira manual da Web sem ferramenta correspondente. Renomear ou arquivar contas e categorias não existe em nenhum dos dois.

As ferramentas também passaram a declarar se são só leitura, se acrescentam registros ou se alteram registros existentes. As descrições dizem quando usar cada uma, em vez de repetir "pela API financeira".

## Decisões tomadas depois da revisão

| Questão | Decisão |
| --- | --- |
| O verde da marca era o mesmo de receita | Item ativo, links e foco passam a `#fafafa`. Verde só para dinheiro que entra e resultado positivo; na marca, só no logotipo ([ADR 0008](../adr/0008-web-visual-system.md)) |
| "Carteira estratégica" era um termo interno | "Carteira de longo prazo" na Web, no MCP e na documentação. `strategic` permanece na API e no banco, sem migration |
| `get_transactions` só filtrava por período | Filtros `accountId`, `categoryId` e `search` na [API](../api.md) e no MCP |
| O Hermes não conhecia o dia do ciclo | `GET /auth/preferences` e `get_dashboard_preferences`, só leitura. A alteração segue restrita à sessão web ([ADR 0018](../adr/0018-financial-cycle.md)) |

A busca da API e a da tela de Transações têm alcances diferentes. A API procura em descrição, contraparte e notas e ignora acentos. A tela filtra no navegador e também procura em categoria, tipo e valor.

## Verificação

- `pnpm typecheck`, `pnpm lint`, `pnpm build` e `pnpm build:demo`: sem erros.
- Testes com PostgreSQL 16 descartável: domínio 46, banco 27, Web 111 e MCP 5, sem falhas nem skips.
- `validate-integration.ts --production`: passou, com filtros, preferência e relatórios do MCP comparados à API. O roteiro exige PostgreSQL 17 ou 18; aqui rodou sobre o 16 por um wrapper temporário.
- `validate-demo.mjs`: passou em 390 px e 1440 px.
- `validate-visual.ts`: 88 de 88 cenários em três execuções seguidas, além de `--audit`, `--entries` e `--statements`. O roteiro foi atualizado para a navegação móvel e o diálogo "Nova transação", e roda as combinações de tela e tema em paralelo.
- `validate-new-transaction.cjs`: passou em 320, 390 e 1440 px, depois de atualizar o nome de um link.
- O roteiro visual revelou um defeito anterior: com "reduzir movimento" ativo, a página podia aparecer sem estilo por um quadro. Corrigido em `globals.css`.
- Leitor de tela e aparelhos físicos não foram testados.
