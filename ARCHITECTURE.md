# Arquitetura — marvin-project

> **Estado atual:** implementação presente; decisões de consistência e BRL em [ADR 0010](docs/adr/0010-platform-consistency-and-brl.md). Evidências datadas e limitações operacionais estão em [verification.md](docs/verification.md).

## 1. Contexto e topologia atual

O projeto é uma aplicação financeira pessoal self-hosted, inicialmente para uma pessoa. A UI e API HTTP estão em `apps/web`; `apps/mcp` é um processo separado que chama a API; os pacotes compartilhados separam contratos, domínio e PostgreSQL.

```mermaid
flowchart LR
  Browser["Navegador"] --> Web["Next.js: UI + API"]
  Hermes["Hermes"] --> MCP["MCP HTTP Streamable"]
  MCP -->|"HTTP + token de serviço"| Web
  Web --> Domain["FinanceService"]
  Domain --> Repository["FinanceRepository"]
  Repository --> PostgreSQL[("PostgreSQL")]
```

Dockerfiles e `infra/compose.yml` estão no checkout. Compose define `web`, `mcp`, `db` e `migrate` sob profile `ops`; o serviço de migration é executado explicitamente. Deploy real, proxy, backup e restauração não foram verificados no homelab. Ver [ADR 0003](docs/adr/0003-homelab-deployment.md) e [docs/deployment.md](docs/deployment.md).

A instalação é coordenada por um único `scripts/install.sh`, publicado sem transformação nas releases; seus prompts de HTTPS, portas e credenciais independem de scripts presentes no bundle. A criação da conta chama o provisionamento existente na imagem Web, com credenciais por stdin e sem acesso SQL no host.

O fluxo de release configurado usa uma versão para o repositório inteiro e publica imagens Web/MCP no GHCR. A atualização do homelab é manual: um script obtém o Compose da release selecionada, baixa as imagens e executa backup e migration antes de iniciar os serviços, sem atualizar o PostgreSQL. O fluxo e a recuperação ainda precisam ser ensaiados no homelab. Ver [ADR 0013](docs/adr/0013-release-images.md).

## 2. Workspaces e limites

| Workspace | Papel no código atual | Fronteira pretendida |
|---|---|---|
| `apps/web` | Next.js UI, handlers HTTP, auth e composição de `FinanceService` + repositório | Único acesso permanente da aplicação ao DB; sem regras financeiras em componentes |
| `apps/mcp` | SDK MCP Streamable HTTP, bearer auth, schemas de entrada e cliente HTTP da API | Sem SQL, `packages/db` ou cálculos financeiros próprios |
| `packages/contracts` | Schemas Zod, DTOs e envelopes públicos | Sem persistência ou dependência de apps |
| `packages/domain` | `FinanceService`, regras monetárias e interface `FinanceRepository` | Sem Drizzle, Next.js ou dependências de apps |
| `packages/db` | Schema Drizzle, cliente PostgreSQL e implementação do repositório | Implementa a porta de persistência do domínio |

O web compõe diretamente domínio e DB no servidor. MCP encaminha operações por HTTP e envia `Idempotency-Key` nas escritas. O Compose não fornece `DATABASE_URL` ao MCP; a rede do banco é interna e somente Web e os jobs temporários de operações participam dela.

Os limites descrevem a estrutura pretendida e a organização observada. Compilação, testes dos workspaces e fluxos HTTP/MCP de dev e produção passaram no gate local. Não há suíte de teste automatizada específica de fronteiras de importação.

Web usa a role PostgreSQL `marvin_app`, sem DDL/ownership. Os jobs de migrations usam `marvin_migrator`, com `MIGRATION_DATABASE_URL`, e o provisionamento inicial de roles usa `DATABASE_ADMIN_URL` administrativa. Credenciais operacionais ficam em `.env.ops`, não carregado pela Web nem entregue ao MCP. Os grants por objeto são versionados e reaplicados pelo runner de migrations; novas tabelas ficam sem acesso runtime até revisão. Ver [ADR 0012](docs/adr/0012-database-runtime-and-migration-roles.md). As contas de login da interface são independentes dessas identidades técnicas.

## 3. API, contratos e autenticação

`packages/contracts` centraliza schemas runtime e contratos de entradas/saídas, exclusivamente em BRL. A API web oferece leituras de contas, categorias, transações, resumo, distribuição por categoria, faturas, configurações de cartão e previsões; escritas de instituição, contas, categorias, receitas, despesas, transferências, compras no crédito, cashback, estornos, pagamentos/fechamento de faturas, previsões, correções e reversões. Toda escrita POST exige chave de idempotência e valida os corpos com Zod.

Limites atuais da API:

- API expõe criação e alteração idempotente das configurações de cartão; mudanças não reescrevem faturas históricas encerradas.
- Fechamento manual de fatura usa rota idempotente. O web também executa catch-up periódico de fechamento automático no runtime Node.
- Preview transacional está exposto em `POST /api/v1/transactions/preview`, sem gravar movimentações; previsões avulsas têm rotas de criar/listar/realizar/cancelar.
- Correções não financeiras são revisões append-only; alterações financeiras usam reversão compensatória e substituição atômica. A rota de contas também retorna limite disponível do cartão quando configurado.

Web valida usuário e hash scrypt no PostgreSQL. Cookie opaco identifica sessão revogável vinculada ao usuário; somente seu hash SHA-256 fica no banco. Sessões expiram em sete dias e exigem usuário ativo. CSRF e validação de origem são preservados. Os limites de cinco tentativas por usuário e trinta no total por 15 minutos são persistidos atomicamente no PostgreSQL, compartilhados entre processos. MCP continua com bearer próprio e token de serviço distinto para a API. Ver [ADR 0011](docs/adr/0011-local-user-and-database-sessions.md).

Autenticar não dá acesso a dados: cada requisição financeira é autorizada em um espaço, conforme §11.

## 4. Domínio financeiro e persistência

A plataforma atual aceita somente BRL. Preparação financeira por operação é compartilhada por preview e commit; o commit revalida em transação. Datas persistidas de faturas prevalecem sobre templates. Situação de pagamento/atraso e crédito são derivados na leitura. Relatórios usam `reporting.load()` com seis buscas em lote dentro de um snapshot, compartilhando projeção de operações efetivas; a série mensal evita uma consulta HTTP por mês. Ver ADR 0010.


`FinanceService` trabalha com `bigint` e `packages/contracts` transmite valores monetários como strings inteiras. O serviço implementa operações idempotentes, saldos derivados de entradas, validação de categorias/moedas, alocação de compra parcelada, cashback, estorno proporcional e pagamentos parciais. O repositório PostgreSQL usa transações serializáveis com retry limitado para falhas de serialização/deadlock; claims idempotentes guardam hash do payload e resultado.

O schema/migration atual inclui instituições, contas, configurações de cartão, categorias, transações, entradas, alocações, previsões, revisões, planos de parcelas, faturas, itens, pagamentos, solicitações de agente e claims de idempotência. Constraints e triggers cobrem limites entre linhas; tabelas de histórico financeiro são protegidas conforme as migrations. As migrations foram aplicadas nos testes PostgreSQL e em clusters descartáveis de recovery; não houve acesso a banco de usuário. Ver [docs/migrations.md](docs/migrations.md) e [docs/verification.md](docs/verification.md).

Decisões operacionais observáveis no código: dias de calendário curtos limitam ao último dia do mês; o restante do estorno entre categorias é distribuído centavo a centavo em ordem estável das alocações efetivas; alterações históricas usam novas operações rastreáveis. `closeAutomaticStatements(throughDate)` é invocado pelo processo periódico do web. Detalhes em [ADR 0005](docs/adr/0005-mvp-operational-behavior.md) e [ADR 0007](docs/adr/0007-automatic-statement-closing.md).

## 5. MCP

O servidor responde em `/mcp` via Streamable HTTP e expõe `/healthz`. Ferramentas incluem consultas, preview, escritas financeiras, configurações de cartão, previsões avulsas, correções e reversões; a lista atual e contratos estão em [docs/mcp.md](docs/mcp.md).

As escritas financeiras são encaminhadas sem acesso direto ao banco. `close_statement` usa a rota idempotente da API; `preview_transaction` não persiste dados. A suíte MCP passou com quatro testes, incluindo chamada Streamable HTTP e replay de cancelamento de previsão. E2E dev e produção passaram pelos fluxos HTTP/MCP; os cenários e limites estão em [docs/integration-validation.md](docs/integration-validation.md).

## 6. UI

O [site público](docs/adr/0020-static-demo.md) inclui uma exportação estática de `apps/web/demo` em `/demo/`. A demonstração compartilha os componentes da Web, os contratos e o serviço de domínio. Seu cliente substitui HTTP e SSE por chamadas locais e notificações na aba. Na aplicação privada, o cliente padrão continua usando HTTP e SSE. Autorização, CSRF, limites de corpo e conexão ao banco permanecem no servidor privado.

As telas usam rotas combinadas (`v1/workspace`, `v1/reports/dashboard` e `v1/reports/details`), e a análise do Hermes usa `v1/overview`. Cada uma lê um único snapshot somente leitura, com número de consultas SQL independente da quantidade de lançamentos. Escritas continuam em transação serializável. Na abertura de uma tela, `server/initial-load.ts` executa essas rotas no servidor e entrega a página preenchida; sem sessão, em caso de falha ou após 1,5 s, o cliente chama a API. Código cliente importa de `@finance/contracts/panel` o que precisa para abrir e carrega os schemas sob demanda por `lib/contract-schemas.ts`. O histórico completo só é carregado ao abrir o formulário de reembolso. Ver [ADR 0023](docs/adr/0023-bulk-reads-and-combined-endpoints.md).

A Home alterna entre mês calendário e mês financeiro. O perfil web guarda o modo e o dia de início. Resumo, categorias e série usam os mesmos limites de ciclo e a projeção econômica existente. A série é calculada em lote. Ver [ADR 0018](docs/adr/0018-financial-cycle.md).

`apps/web` implementa a identidade visual escura nas áreas de resumo, contas, cartões, lançamentos, faturas, relatórios e configurações, no login e nos diálogos. A decisão aceita está no [ADR 0008](docs/adr/0008-web-visual-system.md), apoiada nos [requisitos](specs/refatoracao-visual/requirements.md) e no [design](specs/refatoracao-visual/design.md) da refatoração visual.

O tema é exclusivamente escuro: `.dark` na raiz e `color-scheme: dark`, sem paleta clara, seletor ou adaptação à aparência do dispositivo. `globals.css` centraliza tokens CSS semânticos de superfície/conteúdo, ações, estados, borda, foco e navegação, mapeados por `@theme inline` no Tailwind 4. Esses papéis permitem um tema claro futuro, ainda não implementado. Geist é servida localmente pelo pacote `@fontsource-variable/geist`, sob SIL OFL 1.1, sem buscar fontes em serviço externo.

`components.json` configura shadcn/ui `base-nova`; `components/ui` contém os componentes reais de composição e primitivas Base UI onde aplicável, incluindo botão e diálogo. `app-shell.tsx` concentra navegação lateral desktop, navegação móvel e cabeçalho; `action-dialog.tsx` concentra a apresentação dos formulários, prévias e revisões. `workspace.tsx` mantém coordenação de sessão, consultas e operações. O fluxo de envio preserva corpos HTTP, CSRF, prévia, revisão e reutilização de chave idempotente. No diálogo de nova transação, receita e despesa compartilham os campos principais sem perder valor, descrição, conta e data ao alternar o tipo; detalhes opcionais ficam recolhidos. Despesas usam categoria única com o valor integral por padrão e rateio explícito opcional. A revisão ocupa uma etapa própria, preservando o formulário para edição e nova validação. Consultas de relatório e configuração de cartão descartam respostas obsoletas para evitar associação de dados à seleção errada. O dashboard e os relatórios consultam resumos mensais e distribuição por categoria no domínio, separando moedas; o formulário de nova transação também pode ser apresentado como página, mantendo o mesmo fluxo de revisão.

A rota `/settings` reúne criação de instituições, contas, cartões e categorias e configuração de fechamento dos cartões, reutilizando os formulários existentes. A navegação desktop mostra “Configurações”; no mobile, a área fica em “Mais”. Esses cadastros não aparecem no menu “Outras operações”, nos atalhos do resumo nem nas telas de consulta de contas e cartões. A criação contextual de categoria durante um lançamento continua disponível. Esta organização segue os limites de UI desta seção e reutiliza as entidades do modelo de dados §4, sem mudanças financeiras ou de persistência.

Transações reúne os filtros do histórico e separa as previsões por situação. Os estados de primeiro uso de Nova transação, Contas e Cartões apontam para Configurações, onde cadastros são agrupados por finalidade e separados dos ajustes de saldo e dívida inicial. O detalhe de conta mostra o saldo atual acima dos cartões de gastos. Um link para a lista de contas abre o conteúdo. O cabeçalho usa o seletor de período da Visão geral, com seleção própria para as contas. A distribuição por categoria e o gráfico compacto de meios de pagamento compartilham a apresentação de Relatórios. Cartões e Faturas identificam saldo do cartão, limite disponível, valor a pagar e crédito conforme os dados da API. O diálogo de ajuste restringe as faturas abertas ao cartão selecionado e volta à opção automática ao trocar de cartão. Relatórios compartilha o seletor de período do cabeçalho com a Visão geral. A interface apresenta erro com nova tentativa quando a consulta falha sem dados disponíveis.

A Visão geral apresenta o intervalo selecionado no cabeçalho e a data de referência do patrimônio no resumo. Faturas a pagar, saldos atuais e últimas movimentações aparecem logo após o resumo, seguidos pela evolução mensal e pelos gastos por categoria. A evolução mensal usa o mesmo gráfico de Relatórios (`ResultChart`): receitas acima de zero, despesas abaixo e o resultado em linha. O modo ciclo identifica cada ciclo pelo mês em que termina. A visão Pluggy usa barras diárias, sem a linha. Todas as faturas com saldo em aberto são listadas com vencidas em primeiro lugar e total somado por moeda. Os gastos por categoria são uma lista em ordem de valor, com reembolsos líquidos no fim e acesso ao detalhamento em Relatórios. Os valores exibidos em reais usam `R$`, com centavos inteiros e valores exatos na tabela acessível do gráfico mensal. O seletor de período navega entre os meses com setas e inclui o intervalo anual e as datas nas opções. O mês selecionado é compartilhado com Relatórios. O cabeçalho desktop oferece acesso direto a Nova transação e agrupa as demais operações em Transações, Faturas e Previsões nas páginas de seção. No detalhe da conta, o cabeçalho mostra o seletor de período e Nova transação. A lateral é mais estreita no tablet, com rótulos visíveis e rolagem independente da lista. Na barra móvel, o painel Mais segue a ordem de tabulação, fecha com Escape e indica o destino ativo.

O campo de categoria em novas receitas, despesas, compras no crédito, cashback e previsões permite criar e selecionar categorias ou subcategorias sem sair do formulário. `category-picker.tsx` reutiliza o diálogo existente; `workspace.tsx` chama `POST /api/v1/categories` com CSRF e idempotência, valida a resposta e atualiza as referências locais. A categoria é salva separadamente da transação, inclusive se o lançamento for cancelado. Subcategorias exibem o caminho da hierarquia e a categoria superior é filtrada pelo tipo da operação.

A refatoração não altera domínio, contratos, persistência, API, MCP ou autenticação. Valores continuam usando formatação inteira e moedas separadas. Recursos sem suporte real no Figma são omitidos, inclusive gráficos sem séries completas, metas, sincronização e análises por IA; previsões e demais operações existentes permanecem disponíveis. A organização é mobile first, com estados de carregamento, vazio, erro e sucesso e suporte de foco e movimento reduzido no código.

O grupo de rotas `(workspace)` mantém `WorkspaceRoute` e `Workspace` em um layout compartilhado no client: sessão, conexão SSE, navegação e dados já carregados sobrevivem às trocas de rota. As páginas servidor continuam validando seções e IDs e retornando 404 para caminhos inválidos. Somente o painel de conteúdo usa entrada discreta por opacidade de 180 ms, de 0,9 a 1; o `<main>` e a navegação não são recriados. As páginas usam skeletons de indicadores, listas, formulários e gráficos enquanto as consultas iniciais carregam. Os estados de carregamento usam os próprios cartões, títulos, filtros e seções finais: resumo, distribuição, movimentações, contas, faturas, previsões, comparativos e totais já ocupam suas regiões antes das respostas. Gráficos mensais reservam 256 px no mobile e 288 px no desktop; donuts mantêm 224 px mais margens e gráficos horizontais partem de 160 px. O formulário inline mantém os campos reais desabilitados com aparência de skeleton enquanto carrega suas referências. A sessão inicial preserva o shell; somente dados desconhecidos recebem placeholders. Listas variáveis têm reserva mínima e continuam podendo crescer conforme a quantidade e o conteúdo dos registros, sem truncar dados. Atualizações SSE preservam os componentes e dados visíveis durante o refetch: somente IDs novos na mesma consulta recebem entrada de 280 ms, e as linhas existentes deslocam-se por transformações via Web Animations API. Gráficos Recharts interpolam a geometria sem atraso inicial; barras de participação usam escala e os percentuais interpolam somente sua apresentação. Movimento reduzido remove deslocamentos, interpolação numérica e pulsação dos skeletons. Valores monetários e agregações permanecem inteiros, conforme modelo de dados §§1 e 11.

Resultados datados e limites da validação ficam em [docs/verification.md](docs/verification.md); capturas e verificações de interface estão em [docs/ui-validation.md](docs/ui-validation.md).

O detalhe de conta em `/accounts/<id>` consulta gastos por categoria e meio de pagamento. Relatórios usa a mesma consulta sem filtro de conta. O domínio agrega a projeção de operações efetivas e o adapter carrega os cartões vinculados na mesma transação. Ver [ADR 0016](docs/adr/0016-spending-attribution.md).

Transações reutiliza o seletor de período do cabeçalho da Visão geral com seleção própria. O intervalo personalizado aplica as mesmas datas aos lançamentos e às previsões avulsas. A busca e os filtros por tipo ficam visíveis na barra, enquanto conta, categoria e cancelados ficam em Filtros. O atalho Ver previsões leva à seção de previsões avulsas na mesma página.

Faturas usa o mesmo seletor no cabeçalho com seleção própria e intervalo personalizado. A consulta usa a data de vencimento e mantém as faturas com saldo a pagar retornadas fora do intervalo, identificadas na lista. As ações de fechamento e pagamento ficam junto da fatura correspondente.

Relatórios reúne resumo com variações, evolução mensal, ritmo de gastos, categorias, patrimônio e compromissos. `use-report-details.ts` consulta em paralelo `reports/trends`, `reports/daily-spending` e as categorias do mês ou ano civil anterior. A falha dessas consultas mantém os demais blocos na tela e oferece nova tentativa. A partir de 80 rem, a tela acrescenta o fluxo do dinheiro e a tabela de categorias por mês. A partir de 64 rem, mostra também os gráficos mensais de aportes e rendimentos. Selecionar uma categoria abre as transações que compõem o valor, com link para Transações em `/entries?category=<id ou none>&from=<data>&to=<data>`. O domínio calcula os totais mensais e diários, e a interface deriva acumulados, médias e variações com inteiros. Ver [ADR 0022](docs/adr/0022-reports-organization.md).

Compromissos futuros agrupa o saldo positivo a pagar das faturas, incluindo parcelas, e as despesas previstas nos três meses civis seguintes. A janela de compromissos parte do mês atual em São Paulo, independentemente do período selecionado para os gastos realizados.

Nova transação abre um diálogo compacto a partir do cabeçalho ou da navegação móvel e mantém a tela de origem. A rota `/new` abre o mesmo diálogo sobre Transações e retorna a `/entries` ao concluir ou fechar.

Faturas oferece ações diretas de fechar um ciclo aberto e pagar faturas fechadas com saldo em aberto. O fechamento solicita apenas o identificador da fatura e apresenta os dados do ciclo para conferência. Pagamento e ajuste mantêm a etapa de revisão e recolhem informações opcionais. Os diálogos de operação mantêm o cabeçalho e as ações fora da área de rolagem dos campos.

## 7. Desenvolvimento e validação

Gerenciador: pnpm Workspaces, lockfile na raiz, sem Turborepo. Comandos disponíveis nos manifests:

```bash
pnpm --filter @finance/web dev
pnpm --filter @finance/mcp dev
pnpm --filter @finance/db db:migrate
pnpm typecheck
pnpm lint
pnpm test
pnpm build
```

`pnpm test` executa os workspaces configurados. `bash scripts/test-postgres.sh` provisiona somente PostgreSQL descartável e exige zero skips. Resultados atuais de typecheck, lint, testes, builds Docker/local, E2E e limitações estão em [docs/verification.md](docs/verification.md).

Cada regra é testada na camada que decide o resultado: regras financeiras em `packages/domain`, com repositório em memória; concorrência, constraints e permissões em `packages/db` e nos `*.integration.test.ts`, com PostgreSQL; autorização, status HTTP e contratos nas rotas de `apps/web`, chamadas de verdade por `src/server/test-api.ts`; e o envio de cada ferramenta em `apps/mcp`. Os testes de integração criam um schema descartável com `@finance/db/testing`.

Para desenvolvimento local, `pnpm db:up` aplica `infra/compose.dev.yml`: preserva o volume, publica PostgreSQL somente em localhost e adiciona uma rede bridge de desenvolvimento apenas ao DB. Os scripts de carga/limpeza preferem `MIGRATION_DATABASE_URL` local de `.env.ops`, com fallback para `DEVELOPMENT_DATABASE_URL`; a conexão interna `DATABASE_URL` dos containers é preservada. O Compose de deploy continua sem publicar o banco. Veja [ADR 0009](docs/adr/0009-local-development-database.md).

O pacote DB também fornece `pnpm db:seed` e `pnpm db:clean`, exclusivos para PostgreSQL local de desenvolvimento com confirmação `SEED_DEVELOPMENT=true` e bloqueio em produção. O seed primeiro trunca as tabelas da aplicação, preservando schema e migrations, e cria três meses relativos à data de São Paulo usando `FinanceService`: compras, receitas, despesas e parcelas, com faturas anteriores pagas e atuais abertas em modo manual. A limpeza também pode ser executada separadamente. A carga é atômica por operação, não globalmente; detalhes e efeitos destrutivos estão no README. Essa ferramenta de desenvolvimento não altera as regras de histórico da API.

O seed exercita a correção de saldo inicial para deixar dívida pendente de vínculo (modelo de dados §§20–21) e registra um ajuste em uma fatura aberta pelo serviço financeiro existente (modelo de dados §19).

## 8. Segurança e dados

A [auditoria das comunicações de 07/11/2026](docs/security-audit.md) registra o modelo de ameaças Discord/Hermes → MCP → Web → PostgreSQL, evidências, recomendações priorizadas e limites da revisão. É uma análise parcial: deploy real não inspecionado, um candidato de restauração de sessões pendente e uma lacuna de cobertura das políticas específicas de build. Não representa certificação do homelab nem alteração da arquitetura.

Premissa de implantação informada pelo proprietário: Web acessível somente pela LAN ou VPN; Hermes no mesmo homelab chama MCP somente pela LAN. Discord é a única entrada externa indireta de comandos ao agente. A única rota que pode ficar pública é `POST /api/webhooks/pluggy`, por Cloudflare Tunnel e com chave própria ([ADR 0026](docs/adr/0026-public-pluggy-webhook.md)). Web, MCP e PostgreSQL não são publicados diretamente na internet; essa premissa não substitui a verificação das regras reais de rede.

- Não expor PostgreSQL à rede externa; MCP deve conversar apenas com API HTTP autenticada.
- Dinheiro sempre em unidades mínimas inteiras; moedas permanecem separadas sem FX.
- Transferência interna e pagamento de fatura não criam receita/despesa nova.
- Compra parcelada reconhece a obrigação integral uma vez; itens das faturas não movimentam saldo.
- Escritas compostas devem ser atômicas e idempotentes. Não enviar segredos, payloads financeiros ou mensagens privadas a logs.
- Correções financeiras preservam a operação original e acrescentam lançamentos vinculados; não apagar ou editar histórico encerrado.

A modelagem detalhada e os casos de aceite permanecem em [docs/data-model.md](docs/data-model.md). Estado por requisito está em [docs/verification.md](docs/verification.md).

## 9. Arquivos de documentação

| Arquivo | Conteúdo |
|---|---|
| `README.md` | Estado atual e comandos de desenvolvimento |
| `AGENTS.md` | Regras de contribuição e invariantes |
| `docs/data-model.md` | Handoff financeiro e requisitos do MVP |
| `docs/verification.md` | Evidências, lacunas e validação executada |
| `docs/implementation-decisions.md` | Regras já implementadas no domínio |
| `docs/migrations.md` | Banco, migration, constraints e testes |
| `docs/api.md` | Contratos e endpoints HTTP documentados |
| `docs/mcp.md` | Transporte, auth e ferramentas MCP |
| `docs/deployment.md` | Compose, variáveis e operação planejada |
| `docs/adr/` | Decisões arquiteturais e de comportamento |

## 10. Investimentos

A migration 0013 registra a finalidade nas posições e versiona a configuração da reserva. O domínio separa a alocação estratégica, consolida o patrimônio e usa a projeção econômica das despesas essenciais para calcular a cobertura. Dashboard local e Hermes consomem o mesmo resumo HTTP. Ver modelo §23 e ADR 0001.

O domínio versiona a finalidade das posições e valida a reclassificação pela última versão, mantendo os lotes no fluxo próprio. A migration 0015 permite escolher a duração da meta. A 0016 identifica posições que usam o caixa inicial. O domínio preserva os lançamentos do dia da abertura ao calcular patrimônio e conciliação. A API fornece o alvo dinâmico e distingue patrimônio conhecido e completo. O MCP e a Web usam o mesmo cálculo. Ver modelo §23.

A partir da 0014, Web e MCP usam a mesma API para catálogo, consulta, simulação e registro de operações por lote. O domínio reconstrói a posição até a data do relatório a partir da base agregada e dos eventos em ordem de versão. Simulação e gravação aplicam as mesmas regras. A gravação revalida a versão e persiste evento, transferência e lançamentos associados na mesma transação. O domínio agrega os efeitos dos lotes por período no resumo HTTP, separado das transferências bancárias. A avaliação local independe da Pluggy. Ver modelo §24.

A Web e o MCP usam os contratos de contas, transferências e resumo mensal da API. O domínio deriva o caixa e classifica aportes e devoluções pela direção das entradas. A migration 0009 adiciona a conta de investimento e os valores de abertura por classe. Home, Investimentos e Relatórios usam os dados persistidos. A migration 0011 adiciona posições manuais por conta e data. A Web e o MCP compartilham o histórico e a gravação idempotente pela API. O domínio compara referências consecutivas e mantém o caixa declarado no extrato independente do caixa calculado pelos lançamentos. Os fluxos por ativo e as políticas de custo e avaliação estão descritos como evolução no [modelo de dados, §17](docs/data-model.md#17-investimentos) e no [ADR 0001](docs/adr/0001-investment-accounting.md).

## 11. Espaços financeiros

Todo dado financeiro pertence a um espaço, pessoal ou compartilhado. A autorização tem três camadas:

1. **Web:** identifica a pessoa e o espaço pedido, ou o espaço fixo do token de serviço, e monta o `FinanceService` com um repositório restrito a ele.
2. **`packages/db`:** `runInFinanceSpace` abre cada transação, define `app.space_id` e confere participação e papel. `viewer` recebe uma transação somente leitura. Nas leituras, a participação é conferida só aqui, sem consulta anterior. Nas escritas, uma remoção espera a transação terminar.
3. **PostgreSQL:** RLS e FKs compostas impedem ler ou vincular registros de outro espaço, mesmo com o identificador conhecido.

Regras de administração de participantes ficam em `packages/domain/src/spaces.ts`. O fechamento automático percorre os espaços um a um; a falha em um não interrompe os demais. A conferência da Pluggy percorre do mesmo modo cada pessoa com conciliação ativa. O MCP não conhece espaços. Ver [ADR 0027](docs/adr/0027-financial-spaces.md).

## Ajuste manual de fatura

`FinanceService.createStatementAdjustment` registra diferença positiva ainda não
reconhecida na dívida em uma fatura aberta, como despesa do mês na categoria raiz
`Ajuste de fatura`, inicializada pela migration 0004. UI e MCP usam a API HTTP e o
mesmo preview/commit. Não há plano de parcelas nem repetição automática. Ver
[ADR 0014](docs/adr/0014-statement-adjustment.md).

## Correção de saldo inicial

A dívida na criação do cartão integra a fatura do ciclo de abertura. O domínio
e o PostgreSQL incluem o valor na cobrança e no limite de pagamento. Para
cartões existentes, Web e MCP usam a mesma vinculação explícita a uma fatura
aberta. A consulta de contas identifica a dívida de abertura sem vínculo em
todo o histórico. Visão geral e Faturas sinalizam essa pendência e oferecem o
formulário de vinculação. Web e MCP também permitem corrigir explicitamente
o vínculo para uma fatura anterior, inclusive fechada, conforme o
[ADR 0017](docs/adr/0017-statement-opening-debt.md). O domínio move o valor em
uma transação serializável e registra o motivo no resultado da idempotência.

Complementa §§3–6: contrato `correctOpeningBalanceSchema`, serviço
`FinanceService.correctOpeningBalance`, endpoint POST `accounts/opening-balance`
e tool MCP `correct_opening_balance` compartilham uma operação idempotente.
Configurações oferece “Corrigir saldo inicial”. O adapter altera somente a coluna
de saldo inicial; runner de migrations reaplica o grant específico. A operação
não cria despesa nem itens de fatura. Ver ADR 0015 e modelo §20.

## Atualização de dados em tempo real

A Web oferece `GET /api/events`, um fluxo SSE autenticado pela sessão da interface e restrito a um espaço. Após operações de escrita concluídas na API, inclusive chamadas pelo MCP, e após fechamento automático de faturas, a Web envia um aviso sem dados financeiros. A interface recarrega as consultas existentes ao receber o aviso, ao reconectar e ao voltar ao primeiro plano. Na primeira conexão, só recarrega se a versão dos dados do espaço mudou desde a leitura da página; desconexões são recuperadas pelo EventSource e pela recarga na reconexão. Sessão e participação são verificadas periodicamente. A entrega é eventual: avisos podem ser perdidos entre o commit e a notificação ou durante uma desconexão.

A distribuição é em memória, limitada ao processo Web: múltiplos processos ou réplicas exigem um mecanismo compartilhado e reconciliação. O SSE não é uma fila durável nem substitui o PostgreSQL como fonte dos dados. O proxy precisa encaminhar o fluxo sem buffering e permitir os heartbeats; a conexão não deve ser colocada em cache.

## Integração com Meu Pluggy

O acesso usa o Pluggy Passport, conforme o [ADR 0025](docs/adr/0025-pluggy-passport.md), que também define a identidade das movimentações e quando a pessoa é consultada. O [ADR 0019](docs/adr/0019-meu-pluggy-open-finance.md) documenta o disparo de conferência pelo cron do Hermes e a confirmação Web para movimentações. O piloto autenticado e a ativação do cron no homelab estão pendentes. A Visão geral permite alternar entre dados locais e leitura direta da Pluggy no mesmo período. O [desenho](specs/pluggy/design.md) registra limites do Meu Pluggy, fronteiras de segurança e semântica financeira. O [plano](specs/pluggy/tasks.md) organiza a implementação em fases paralelas.

As duas fontes compartilham os componentes de resumo e gráficos da Home. A visão Pluggy recebe da API o resumo calculado pelo domínio a partir do extrato externo, incluindo evolução diária e despesas por categoria do provedor.
