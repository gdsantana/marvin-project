# ADR 0021 — Dimensões dos controles do Marvin

Aceita em 16/12/2026.

## Contexto

Busca, filtros e seletores de uma mesma barra tinham alturas diferentes. As telas definiam tamanhos próprios e o espaçamento interno dos grupos aumentava a altura final.

## Decisão

O aplicativo, o login e a demonstração compartilham os tokens de `apps/web/src/app/globals.css` e os componentes em `apps/web/src/components/ui`. A barra de Transações é a referência para controles de uma linha.

| Contexto | Altura mínima e lado dos botões de ícone | Fonte de campos e selects |
| --- | --- | --- |
| Padrão, inclusive toque em tela grande | 2,75 rem (44 px) | 1 rem (16 px) |
| A partir de 64 rem com ponteiro principal preciso | 2,25 rem (36 px) | 0,875 rem (14 px) |

- Usar `Button`, `Input`, `InputGroup`, `NativeSelect` e `SegmentedControl`. Links com aparência de botão usam `buttonVariants`. Controles compostos usam `--control-height` e `--control-font-size`.
- Usar 10 px de preenchimento horizontal, 8 px entre controles e 6 px entre ícone e texto. Botões usam texto de 12 px e ícones de 14 px. Botões só com ícone têm nome acessível.
- Seletores exclusivos e abas de painéis usam o mesmo `SegmentedControl` com duas ou mais opções. Um único indicador acompanha a posição e a largura da opção selecionada em 200 ms com desaceleração. Com redução de movimento, a seleção muda imediatamente. O indicador fica dentro da altura do grupo. Cada opção mantém a área de toque completa. Preservar foco visível e estado selecionado.
- Em telas estreitas, reorganizar a barra, reduzir espaços laterais ou ocultar informação auxiliar antes de reduzir a área de toque.

## Consequências e revisão

As telas podem definir largura e posicionamento. Alterações de densidade devem ser feitas no componente compartilhado e registradas nesta decisão. Seletores integrados a títulos e ao cabeçalho compacto podem acompanhar a tipografia local, mantendo a altura do controle. Navegação, cartões interativos, linhas expansíveis, campos multilinha e o campo de valor em destaque têm hierarquia própria e podem crescer.

Ao alterar controles, verificar a barra de Transações e formulários em telas estreitas e largas. O script `scripts/validate-demo.mjs` mede busca, grupo, opções, botão de filtros e seletor de conta na demo. Conferir também toque em tela grande, foco por teclado e ausência de rolagem horizontal.
