---
target: Diálogos do Marvin Finanças
total_score: 22
max_score: 40
na_heuristics:
p0_count: 0
p1_count: 2
target_identity: "file:/home/gdsantana/marvin-project/apps/web/src/components/action-dialog.tsx"
target_fingerprint: "sha256:360835d6ca6c9037997464b6c94d95242f1ac66ed72418bf274b417a940d3374"
target_path: /home/gdsantana/marvin-project/apps/web/src/components/action-dialog.tsx
timestamp: 2026-11-28T02-40-31Z
slug: src-components-action-dialog-tsx
---
Método com duas avaliações independentes de design e evidência no navegador.

# Diálogos do Marvin Finanças

Modo Operate. Avaliação heurística de 22/40.

| Heurística | Nota |
|---|---:|
| Visibilidade do estado | 3/4 |
| Linguagem familiar | 2/4 |
| Controle e liberdade | 3/4 |
| Consistência | 2/4 |
| Prevenção de erros | 2/4 |
| Reconhecimento | 2/4 |
| Eficiência | 2/4 |
| Minimalismo | 2/4 |
| Recuperação de erros | 2/4 |
| Ajuda contextual | 2/4 |

A base visual acompanha o Marvin. Fechar fatura e Ajustar fatura usam uma estrutura semelhante apesar de efeitos distintos. O detector encontrou zero ocorrências. No Chromium com dados sintéticos, ambos abriram com foco no campo relevante e fecharam com Escape. Em 390 × 844, ambos exigiram rolagem para chegar aos botões. Ajustar fatura também exigiu rolagem em 1440 × 844. Nenhum apresentou rolagem horizontal nesses tamanhos.

## Prioridades

1. **P1 · Transformar Fechar fatura em confirmação curta.** A API recebe o ID da fatura, mas a interface exige descrição e apresenta datas, estabelecimento, notas e status. Remover os campos e Tipo de registro. Preselecionar a fatura ao iniciar pela própria linha. Na ação geral, manter seleção, mostrar cartão, fechamento, vencimento e saldo a pagar ou crédito. Explicar o efeito do fechamento e incluir estados de ausência de faturas abertas e de sucesso.
2. **P1 · Guiar operações com efeito financeiro.** Em Pagar fatura, excluir faturas quitadas ou com crédito e destacar o saldo a pagar. Em Ajustar fatura, destacar a diferença, o ciclo e a confirmação contra duplicidade. Antecipar o efeito na revisão e manter os detalhes opcionais recolhidos.

## Polimento compartilhado

Para formulários longos, manter título e ações visíveis com rolagem no conteúdo e margem para o foco. Usar ajuda específica junto aos campos e dd/mm/aaaa nas datas exibidas em resumos. Conferir controles nativos em ambientes com locale distinto. Preservar prévia, estados de envio e retorno de foco. Usar o ícone compartilhado de fechar.

Quem fecha pela primeira vez pode confundir data e status com o ciclo. Quem faz isso no celular perde acesso visual ao botão. Quem usa teclado tem foco inicial e Escape nos exemplos testados. A navegação após revisão e erros merece verificação.

Pergunta de design para implementação. Quanto da seleção pode ser resolvido na própria linha da fatura, antes de abrir o diálogo?
