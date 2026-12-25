# ADR 0008 — Sistema visual da aplicação web

- Data: 2026-10-26
- Status: aceito, conforme aprovação da pessoa mantenedora

## Contexto

A refatoração visual aproxima as telas existentes da referência Figma sem alterar capacidades financeiras. Os [requisitos](../../specs/refatoracao-visual/requirements.md) definem tema exclusivamente escuro, aparência semântica compartilhada e omissão de funcionalidades sem suporte real. O [design](../../specs/refatoracao-visual/design.md) orienta extração incremental de apresentação e preservação de contratos e operações.

A mudança se limita à UI em `apps/web`, respeitando [ARCHITECTURE.md §6](../../ARCHITECTURE.md#6-ui) e os invariantes do [modelo financeiro §§1 e 11](../data-model.md). O protótipo não autoriza novas métricas, integrações ou regras financeiras.

## Decisão

1. Disponibilizar somente tema escuro, inclusive no login e nos diálogos. A raiz recebe `.dark` e `color-scheme: dark`; não há paleta clara, seletor de tema ou detecção da preferência de aparência do dispositivo.
2. Centralizar em `globals.css` tokens CSS semânticos e pares de superfície/conteúdo, além de ações, estados, bordas, entrada, foco e navegação. O mapeamento `@theme inline` integra esses papéis ao Tailwind 4. Um tema claro futuro poderá fornecer outros valores para os mesmos papéis; essa preparação não constitui implementação de tema claro.
3. Usar shadcn/ui com estilo `base-nova`, registrado em `apps/web/components.json`, e componentes reais em `components/ui`. Base UI fornece primitivas de comportamento onde aplicável, incluindo botão e diálogo; cartões, campos e feedback são composições locais dessa base visual. Não se trata apenas de aplicar cores a controles próprios.
4. Servir Geist e JetBrains Mono localmente por `@fontsource-variable/geist` e `@fontsource-variable/jetbrains-mono`, importadas no layout, com alternativas de sistema. Ambas usam SIL Open Font License 1.1, conferida nos pacotes instalados; preservar avisos e licenças na redistribuição. Não depender de requisições de fontes a serviços externos. Atualização de 25/12/2026: JetBrains Mono foi removida; valores usam Geist com algarismos tabulares.
5. Separar apresentação incrementalmente: `app-shell.tsx` organiza cabeçalho e navegação mobile/desktop; `action-dialog.tsx` apresenta campos, prévias e revisões; `workspace.tsx` mantém sessão, consultas e coordenação das operações. Tipos de apresentação e formatação compartilhada ficam no web. Domínio e contratos permanecem intactos, assim como API, MCP, persistência e autenticação.
6. Preservar o fluxo de envio existente, incluindo montagem dos corpos, CSRF, prévia, revisão e reutilização da chave idempotente. Componentes de apresentação não mantêm cálculos financeiros próprios.
7. Omitir funcionalidades do Figma sem implementação ou dados suficientes: metas, sincronização bancária, análises por IA, séries históricas e gráficos por categoria indisponíveis. Não substituí-las por exemplos financeiros, controles desabilitados ou anúncios de funcionalidades futuras. Preservar previsões e operações já existentes, valores inteiros e separação por moeda.

## Alternativas consideradas

- Apenas trocar cores dos controles próprios: menor esforço inicial, mas mantém duplicação de estilos e comportamentos. A adoção limitada das primitivas e composições shadcn foi preferida para consistência.
- Reescrever toda a interface e seu fluxo de dados: aumenta o risco de alterar prévias, confirmações e idempotência. A extração incremental preserva a coordenação existente.
- Copiar integralmente o Figma, incluindo dados ilustrativos, ou entregar tema claro agora: contraria o escopo aprovado e poderia comunicar capacidades financeiras inexistentes.

## Consequências e limites

A apresentação passa a compartilhar tokens, tipografia e variantes; novos componentes devem consumir esses papéis. O web assume a manutenção das composições shadcn e das dependências Base UI e Fontsource. Os estilos legados sem consumidores foram removidos após a migração.

Mobile first, foco visível, estados de consulta e preferência por movimento reduzido orientam a implementação. Primitivas acessíveis não comprovam, sozinhas, conformidade WCAG, contraste ou operação integral por teclado. A identidade pode se afastar de amostras literais do Figma quando a legibilidade exigir ajustes.

## Verificação e acompanhamento

A implementação é verificada por typecheck, lint, build, testes financeiros em PostgreSQL descartável, integração web/MCP e cenários de navegador com dados sintéticos. Os comandos, resultados e limites estão em [docs/ui-validation.md](../ui-validation.md). Essa validação não equivale a uma certificação integral WCAG ou a testes em dispositivos físicos.

Reavaliar a decisão quando houver demanda aprovada por tema claro ou novos dados/recursos reais, ou quando validações demonstrarem limitações das primitivas escolhidas. Novas capacidades financeiras exigem escopo próprio; esta decisão não as autoriza.

## Refinamento de movimento — issue #33

A UI reutiliza CSS, Web Animations API e Recharts, sem nova dependência. Entrada de página por opacidade, skeletons por componente e atualizações animadas preservam consultas e contratos. O refetch SSE mantém os dados visíveis; primeira carga e mudança de período não são tratadas como inserções. `prefers-reduced-motion` remove deslocamentos e interpolação de gráficos e percentuais. A animação altera somente apresentação, sem interpolar dinheiro ou persistir valores intermediários.

O grupo `(workspace)` mantém a composição financeira em um layout client persistente, evitando reiniciar sessão e SSE a cada troca de rota. Páginas servidor mantêm validação de rota e 404. A animação se restringe ao painel de conteúdo, com opacidade de 0,9 a 1 em 180 ms; o shell permanece estável. Listagens aguardam a consulta do escopo correto antes de exibir registros, evitando mostrar dados de outro período ou seção durante a navegação.

Skeletons devem ocupar a estrutura final de cada componente, em vez de substituir a tela por um grid genérico. Títulos, filtros, cartões e seções permanecem montados; apenas valores, gráficos e linhas desconhecidos são substituídos. Áreas de gráficos têm a mesma altura mínima nos estados de carregamento, vazio e com dados; listas usam reservas mínimas sem limitar a quantidade de registros. O formulário usa sua própria geometria para os placeholders, com controles desabilitados até carregar referências. Atualizações SSE mantêm os dados atuais visíveis.

## Cor de interação separada da cor de receita

Atualização de 25/12/2026. `primary`, `ring` e os papéis equivalentes da barra lateral deixam de repetir o verde `#4edea3` de `success` e passam a `#fafafa`, a mesma cor das ações principais. O verde fica reservado a dinheiro que entra e resultado positivo, para que o item ativo do menu ou um link não pareça uma receita. O logotipo mantém o verde.
