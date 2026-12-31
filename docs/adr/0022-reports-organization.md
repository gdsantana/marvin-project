# ADR 0022 — Organização da tela de Relatórios

## Status

Proposto em 25/12/2026, para revisão no pull request da issue #32.

## Contexto

A tela separava resumo, indicadores e comparação mensal em três cartões com os mesmos números. As categorias não tinham ordem, receitas apareciam como despesas de R$ 0,00 e nenhum valor levava às transações. Investimentos não tinham gráfico. O desktop mostrava o mesmo conteúdo do mobile.

## Decisão

Cada bloco responde a uma pergunta e nenhum número principal se repete em dois cartões.

| Pergunta | Bloco | Telas |
| --- | --- | --- |
| Como foi o período? | Resumo com seis indicadores e variações | Todas |
| Estou melhorando mês a mês? | Evolução mensal | Todas |
| Estou gastando mais rápido que antes? | Ritmo de gastos | Todas |
| De onde veio e para onde foi? | Fluxo do dinheiro | A partir de 80 rem |
| Em que gastei e o que mudou? | Gastos ou receitas por categoria | Todas |
| Quais categorias estão crescendo? | Categorias ao longo do tempo | Todas |
| Quanto foi cada categoria em cada mês? | Detalhamento mensal | A partir de 80 rem |
| Meu patrimônio cresce? | Evolução do patrimônio | Todas |
| Quanto apliquei e quanto rendeu? | Aportes e resgates, Rendimentos | Totais em todas, gráficos a partir de 64 rem |
| O que já está comprometido? | Compromissos futuros | Todas |

- Cores, fonte, textos e percentuais seguem o [sistema visual](../frontend/design-system.md) usado no Início.
- As médias mensais consideram somente meses encerrados. O mês em andamento é identificado.
- O período atual é comparado com o mês ou ano civil anterior completo no resumo. O ritmo de gastos compara os dois no mesmo ponto.
- Rendimentos vêm somente das operações registradas. A tela não calcula rentabilidade percentual nem índices de referência.
- O domínio fornece totais por mês e por dia. Séries longas têm limite de 24 meses por consulta.

## Consequências

A tela faz até quatro consultas adicionais ao abrir ou trocar o período. Todas leem a mesma projeção em memória, que cresce com o histórico. Se o tempo de resposta crescer, agrupar as consultas ou agregar no banco.

Relacionado à [issue #32](https://github.com/gdsantana/marvin-project/issues/32).
