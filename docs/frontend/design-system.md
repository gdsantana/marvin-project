# Identidade visual Marvin Finanças

Referência: https://www.figma.com/design/CpQA20cURuJQxt8wFlftJD/Marvin-Finnace-app?node-id=0-1

Frames consultados: dashboard mobile `2009:5`, dashboard desktop `2009:924`, extrato mobile `2009:403`, extrato desktop `2009:1466`, nova transação desktop `2009:2033` e relatórios desktop `2009:2363`.

## Fundação compartilhada

Os tokens ficam em `apps/web/src/app/globals.css`. Os componentes de interface usam os nomes semânticos do Tailwind para propagar a identidade às contas, cartões, faturas, relatórios, formulários e login.

| Token | Valor | Uso |
| --- | --- | --- |
| background | #09090b | Fundo |
| card | #121215 | Cartões |
| surface | #18181b | Superfícies internas |
| primary e ring | #fafafa | Item ativo, links e foco |
| success | #4edea3 | Valores de entrada e resultado positivo |
| destructive | #ffb2b7 | Valores de saída e erros |
| chart-income | #10b981 | Séries de entradas |
| chart-expense | #e11d48 | Séries de saídas |
| chart-1 a chart-5 | #3987e5, #d95926, #9085e9, #c98500, #e24d8b | Categorias em gráficos, sempre nesta ordem |
| chart-neutral | #a1a1aa | Categorias somadas em “Outras” e período anterior |
| border | #27272a | Divisórias |

Geist Variable é a única fonte da interface; valores usam `tabular-nums` para alinhar colunas. O raio base é 12 px. A ação padrão usa fundo claro, conforme as ações principais desktop no Figma.

## Regras de conteúdo

- Verde indica só dinheiro que entra ou resultado positivo; vermelho, despesa em resumos, atraso e erro. Não use essas cores para categorias, links, foco, item ativo ou progresso. Na identidade da marca, o verde fica restrito ao logotipo.
- Compare categorias com barras em ordem de valor. Reserve a rosca para poucas partes de um total.
- Mostre estado, ícone ou selo só quando ele muda o que a pessoa faz. "Precisa revisar" aparece; "Confirmado", não.
- Mostre o mesmo dado uma vez por tela. Transferência tem um valor e "Origem → Destino".
- Dinheiro sempre com `R$` e centavos; percentuais com uma casa decimal.
- Escreva para quem usa: "Despesas previstas", "Marcar como paga". Termos internos, como idempotência ou saldo derivado, ficam na documentação.

Os motivos e as referências estão na [revisão da interface](revisao-interface-e-mcp.md).

## Botões e seletores

A [ADR 0021](../adr/0021-control-sizing.md) define a densidade dos controles. Use os componentes de `ui` sem sobrescrever altura, fonte ou preenchimento por tela. O token `--control-height` reserva 44 px por padrão e 36 px a partir de 64 rem com ponteiro preciso. Separe controles adjacentes com `gap-2`. Para opções exclusivas, use `SegmentedControl` de `ui/segmented-control`. Passe `label`, `value`, `onChange` e uma lista `items` com pelo menos duas opções. Cada opção recebe `value`, `label` e, se necessário, `count` ou `accessibleLabel`.

Quando as opções alternam painéis, use `SegmentedControl tabs` dentro de `Tabs.Root` com o mesmo `value`. O controle de seleção fica no `Tabs.Root` e cada `Tabs.Panel` recebe o valor da opção correspondente.

### Menus de seleção

Use `NativeSelect` para listas de opções. O menu compartilha a classe `menu-surface` com o painel de filtros. Preserve a distância de 8 px do campo, a altura mínima de cada opção e a marca de seleção junto ao destaque verde. Listas longas rolam dentro do menu. O navegador mantém o menu do sistema quando não oferece suporte a `appearance: base-select` e `::picker(select)`.

No celular, os diálogos abrem como painel na base ou em tela inteira, e o Voltar do sistema os fecha. Ver [ADR 0024](../adr/0024-mobile-dialogs.md).

## Adaptação aos recursos existentes

A navegação mobile oferece Início, Nova, Transações, Relatórios e Mais. Mais preserva o acesso às contas, cartões, faturas e saída. O Figma usa Perfil, mas não existe essa rota na aplicação.

Gráficos usam dados reais por moeda. Não se introduziram indicadores fictícios de sincronização bancária, orçamento ou inteligência artificial. Percentuais de categorias mantêm a base em valores absolutos e informam a possibilidade de despesas negativas por reembolsos.

## Extrato, relatórios e nova transação

O extrato combina busca, tipo, conta e categoria. Categorias divididas são pesquisadas individualmente, e o filtro de conta considera todas as entradas de uma transferência. Limpar filtros restaura a lista completa. A tabela mantém rolagem horizontal no desktop quando necessário; valores longos podem quebrar linha nos cartões mobile.

Relatórios empilham os blocos em mobile. Em telas grandes, usam duas colunas e acrescentam o fluxo do dinheiro e a tabela de categorias por mês. Os gráficos mostram seis meses na visão mensal e doze na anual, a partir do primeiro mês com lançamentos.

O Início e Relatórios usam o mesmo gráfico de evolução mensal. Os gráficos usam uma única escala cada. Receitas ficam acima de zero e despesas abaixo. Cada gráfico tem legenda quando há mais de uma série, valores exatos na dica e tabela equivalente para leitores de tela. Selecionar uma categoria no ranking ou na tabela funciona por teclado. O fluxo do dinheiro repete essa ação apenas com ponteiro.

A nova transação mantém os campos e o fluxo de revisão existentes, com uma lateral de saldos por conta e movimentações recentes no desktop. No mobile, esse contexto aparece depois do formulário. Saldos são atuais, sem simular um saldo projetado antes da validação.

Validação desta entrega: `pnpm typecheck`, `pnpm lint`, `pnpm build` e `pnpm test` com PostgreSQL descartável passaram. Foram 50 testes aprovados, sem skips, incluindo relatórios por categoria, filtros, formatação, histórico anual com 12 meses, parcelamento, seed e limpeza. O banco de desenvolvimento não foi alterado por essa validação. A comparação visual em navegador permanece pendente.

## Pendências de fidelidade

Esta adaptação ainda não representa uma reprodução integral validada das telas do Figma. Relatórios mantêm as análises existentes; o formulário mantém os campos e a revisão financeira já implementados. Faltam comparação visual em navegador mobile e desktop e conferência dos assets exportados. O download do asset de marca falhou por resolução de DNS no ambiente; manteve-se o WebP existente, também referenciado nos metadados de ícones. O arquivo de ícone SVG legado continua no projeto.
