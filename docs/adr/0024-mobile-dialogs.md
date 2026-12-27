# ADR 0024 — Diálogos e painéis no celular

## Status

Proposto em 27/12/2026, para revisão no pull request.

## Contexto

No celular, os diálogos eram cartões centralizados com a mesma estrutura do desktop. Em formulários longos, o título, o botão de fechar e a ação principal saíam da tela com a rolagem. O Voltar do sistema abandonava a tela e um toque fora do diálogo o fechava; nos dois casos, o que havia sido preenchido se perdia. Criar uma categoria abria um diálogo sobre outro.

## Decisão

`components/ui/dialog.tsx` define o comportamento para todas as telas. Abaixo de `sm`:

| Conteúdo | Apresentação |
| --- | --- |
| Consulta, filtro ou formulário curto | Painel na base da tela (`mobile="sheet"`, padrão) |
| Formulário longo | Tela inteira (`mobile="full"`) |

- O título, o botão de fechar e as ações ficam visíveis durante a rolagem. O painel não tem alça de arraste.
- Voltar fecha o diálogo e mantém a tela. Com dados preenchidos, Voltar e o toque fora perguntam antes de descartar. Fechar, Cancelar e Escape são ações explícitas e não perguntam.
- Quando cada mudança vale na hora, como nos filtros, usar `confirmDiscard={false}`.
- Não abrir um diálogo sobre outro. "Criar categoria" fica dentro do próprio formulário.
- No desktop, o diálogo continua centralizado e os filtros continuam ancorados ao botão.

Para o Voltar funcionar, `hooks/use-back-closes.ts` acrescenta ao histórico uma entrada com o mesmo endereço e a remove ao fechar. O ouvinte de `popstate` precisa ser registrado antes do roteador do Next.js; por isso é carregado em `src/instrumentation-client.ts`, e em `demo/instrumentation-client.ts` na demonstração. Uma navegação feita ao fechar o diálogo deve usar `afterDialogCloses`, para não ser desfeita pela remoção dessa entrada.

Fontes: Nielsen Norman Group sobre [painéis na base da tela](https://www.nngroup.com/articles/bottom-sheet/) e [fechamento acidental](https://www.nngroup.com/articles/accidental-overlay-dismissal/). A pergunta antes de descartar é decisão deste projeto.

## Consequências

- Um link seguido dentro do diálogo mantém a entrada extra no histórico. Ao voltar para a tela de origem, um toque em Voltar pode não ter efeito visível.
- A solução depende da ordem dos ouvintes do Next.js 15. Ao atualizar o framework, executar `scripts/validate-visual.ts`, que cobre Voltar, descarte e `/new`.
