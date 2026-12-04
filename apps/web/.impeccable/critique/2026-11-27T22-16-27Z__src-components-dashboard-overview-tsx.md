---
target: Dashboard inicial do Marvin
total_score: 23
max_score: 40
na_heuristics:
p0_count: 0
p1_count: 2
target_identity: "file:/home/gdsantana/marvin-project/apps/web/src/components/dashboard-overview.tsx"
target_fingerprint: "sha256:eb2f569b7bc75adc405c975273a0c45455838a0dfd5d569d74553723eb98d099"
target_path: /home/gdsantana/marvin-project/apps/web/src/components/dashboard-overview.tsx
timestamp: 2026-11-27T22-16-27Z
slug: src-components-dashboard-overview-tsx
---
# Crítica do dashboard inicial

Método com duas avaliações independentes. A revisão de UX usou a captura desktop e o código. A verificação técnica incluiu o detector e uma cópia do app com dados fictícios.

## Usabilidade

23/40. Avaliação heurística da Visão geral.

| Heurística | Pontos |
|---|---:|
| Visibilidade do estado | 3 |
| Linguagem do usuário | 2 |
| Controle e liberdade | 3 |
| Consistência | 2 |
| Prevenção de erros | 2 |
| Reconhecimento | 3 |
| Eficiência | 2 |
| Minimalismo | 2 |
| Recuperação de erros | 3 |
| Ajuda contextual | 1 |

## Identidade e pontos fortes

O tema escuro, a navegação com ícones e rótulos e os valores tabulares dão coerência de extrato financeiro. O patrimônio tem destaque claro. O filtro nativo e a tabela acessível do gráfico são boas bases. A composição privilegia a análise histórica e deixa em segundo plano os fluxos cotidianos do Marvin. O detector retornou zero ocorrências em dashboard-overview.tsx, finance-charts.tsx, app-shell.tsx e workspace.tsx.

## Prioridades

1. **P1 · Explicitar o recorte financeiro.** Colocar o seletor junto de Visão geral, mostrar as datas e usar Resumo do período. Informar a data de referência e a composição do patrimônio registrado, incluindo dívidas dos cartões. Uniformizar Receitas e Despesas líquidas nos indicadores e no gráfico. Mostrar R$ na interface em pt-BR. Comando sugerido · `$impeccable clarify`.
2. **P1 · Aproximar faturas e movimentações dos totais.** Na renderização fictícia de 390 × 844, Próximas faturas começa em y=2558 e Últimas movimentações em y=1726. Destacar fatura vencida ou mais próxima, com vencimento, situação e valor em aberto. Diferenciar ausência de cartão de ausência de faturas pendentes. Comando sugerido · `$impeccable layout`.
3. **P2 · Enxugar a análise de gastos.** O donut e nove barras repetem a distribuição, com cinco cores reutilizadas. Propor cinco categorias ranqueadas com valores e acesso ao relatório completo. Se mantiver percentuais, explicar o denominador junto à lista, sobretudo em caso de estorno. No gráfico mensal, explicitar a janela de datas e mostrar valores ou escala em reais, convertendo o eixo hoje normalizado. Comando sugerido · `$impeccable distill`.
4. **P2 · Tornar a ação previsível.** Buscar transações… parece campo de busca, mas leva ao extrato. Usar o rótulo Ver transações e destacar Nova transação como ação direta. Comando sugerido · `$impeccable clarify`.

## Situações de uso

Quem abre a tela para conferir uma fatura precisa rolar dois blocos analíticos altos, sobretudo no celular. Quem lê o gráfico com baixa visão tem dificuldade para estimar valores com escala oculta e meses em texto discreto. O gráfico já tem uma tabela para tecnologias assistivas.

## Observações

O texto Sistema operacional financeiro ocupa espaço antes do título e o ponto verde tem aparência de status. Na captura enviada, o indicador de desenvolvimento do Next se sobrepõe parcialmente a Sair.

## Direção para discussão

Resumo do período seguido de faturas e movimentações, com a análise mensal e por categoria depois. Qual informação merece chegar primeiro após os totais no uso diário?
