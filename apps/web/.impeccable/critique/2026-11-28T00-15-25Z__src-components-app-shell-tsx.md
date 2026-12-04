---
target: Menu lateral e cabeçalho do Marvin
total_score: 26
max_score: 40
na_heuristics:
p0_count: 0
p1_count: 2
target_identity: "file:/home/gdsantana/marvin-project/apps/web/src/components/app-shell.tsx"
target_fingerprint: "sha256:0252a9316e186c591c9aad847061d335d990edb603fa0a53758c9f3da3403dbd"
target_path: /home/gdsantana/marvin-project/apps/web/src/components/app-shell.tsx
timestamp: 2026-11-28T00-15-25Z
slug: src-components-app-shell-tsx
---
⚠️ DEGRADED: single-context (segundo agente interrompido por limite de uso, detector executado no chat principal após a avaliação independente de design).

# Menu lateral e cabeçalho do Marvin

Avaliação heurística de 26/40. A inspeção usou a interface atual em desktop, tablet e celular, além de uma sessão Chromium com dados fictícios para verificar foco, indicação de rota e uso em janela baixa.

| Heurística | Nota |
|---|---:|
| Visibilidade do estado | 3/4 |
| Linguagem familiar | 3/4 |
| Controle e liberdade | 2/4 |
| Consistência | 2/4 |
| Prevenção de erros | 3/4 |
| Reconhecimento | 3/4 |
| Eficiência | 3/4 |
| Minimalismo | 3/4 |
| Recuperação de erros | 2/4 |
| Ajuda contextual | 2/4 |

A identidade escura, a marca e o botão principal dão unidade à estrutura do Marvin. A navegação já usa ícones rotulados, alvos de 44–48 px, indicador nos destinos principais e atalho para o conteúdo. Nomes como Contas, Cartões e Faturas comunicam destinos úteis para o controle financeiro. A relação entre navegação, atalho e seleção de operação precisa ficar mais clara. O detector retornou zero ocorrências em app-shell.tsx e dashboard-overview.tsx.

## Prioridades

1. **P1 · Corrigir foco e orientação em Mais.** A 390 px, Enter abre o painel com foco no gatilho, Tab pula os links e Escape mantém o painel aberto. Após abrir Faturas, a barra inferior fica sem seção ativa. Colocar os links na sequência de foco, associar gatilho e painel, fechar com Escape e devolver o foco ao gatilho. Destacar Mais quando a rota estiver no painel e aplicar aria-current ao link real. Comando sugerido · impeccable harden.
2. **P1 · Adaptar o menu lateral a tablets e janelas baixas.** A lateral de 256 px ocupa um terço da largura a 768 px. Em 768 × 500, tem conteúdo de 584 px e Sair começa em y=524. Permitir que a lista role internamente preservando o rodapé acessível e usar uma lateral mais estreita com rótulos no tablet. Comando sugerido · impeccable adapt.
3. **P2 · Dar um lugar claro para cada ação.** A lateral e o cabeçalho repetem Nova transação. Ver transações aponta para Transações. Outros registros mistura dez opções, várias já disponíveis no fluxo Nova transação, incluindo receita e despesa. Concentrar a ação de nova transação no cabeçalho desktop e na barra móvel. Manter destinos na navegação e organizar as operações secundárias por tarefa. Comando sugerido · impeccable distill.
4. **P2 · Unificar termos e revelar o intervalo.** Transações abre Lançamentos. Usar Transações como nome do destino. Remover rótulos que repetem a função do entorno, como Navegação. O intervalo exato do filtro fica visível a partir de 1280 px. Manter o controle no cabeçalho e tornar as datas consultáveis ao abrir o seletor compacto. Comando sugerido · impeccable clarify.

## Situações de uso

Quem navega por teclado precisa alcançar as opções sem voltar pelo Tab. Quem acompanha faturas pelo celular precisa saber em qual seção está depois de sair do painel. Quem registra operações com frequência se beneficia de um botão primário estável e de verbos distintos para pagar, ajustar ou fechar fatura.

## Discussão

A lateral compacta pode preservar todos os rótulos no tablet. A organização do seletor tem que manter um caminho claro para as operações secundárias que o usuário usa hoje.
