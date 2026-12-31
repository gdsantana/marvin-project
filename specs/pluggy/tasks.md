# Plano de implementação da integração Pluggy

> O acesso pessoal agora é feito pelo Pluggy Passport. Onde este documento cita o Dashboard, o conector 200 ou o fluxo Demo, vale o [ADR 0025](../../docs/adr/0025-pluggy-passport.md).

**Status** — MVP implementado no checkout. Piloto autenticado e ativação pendentes. Veja o [desenho](design.md) e o [piloto com fixtures](pilot.md). Os requisitos estão na seção 1 do desenho. As fases podem ser integradas com a integração desativada até a validação correspondente.

| Verificação | Resultado esperado | Tarefa |
| --- | --- | --- |
| P1 | Nenhum segredo em resposta, HTML de leitura, logs, MCP ou dump sem cifragem. Bearer, usuário incorreto e CSRF inválido são recusados nas rotas Web. Falha na rotação preserva o par anterior. | 2.2, 3.1 |
| P2 | Consumo completo das páginas v2 e de contas, sem escapar do escopo. Consentimento expirado, cobertura desconhecida e leitura parcial nunca viram saldo zero. | 1.1, 2.1, 3.4 |
| P3 | Disparo Hermes às 09:00, falha do agente após a coleta, reexecução e chamada manual concorrente preservam o checkpoint. Entrada atrasada e repetição geram uma única evidência. | 3.2, 3.3 |
| P4 | Compra manual existente, repetição de valor no mesmo dia e falta de horário preservam o saldo e produzem motivos verificáveis. Pix próprio, parcela, pagamento e pendência bancária não geram despesa simples. | 2.3, 4.1 |
| P5 | Confirmação com versão ou payload divergente, expirada ou por agente é recusada. Dois cliques, replays e concorrência com lançamento manual não duplicam o evento. | 4.1, 4.2, 5.1 |
| P6 | O seletor preserva o intervalo e a conferência ao trocar de fonte. A leitura externa não grava extrato. Respostas atrasadas, falhas e rotação preservam a origem indicada. | 3.4, 4.3, 5.1 |

## Fase 0 — Validar e fixar interfaces

- [x] **1.1 Contrato documentado e fixtures do Meu Pluggy** — agente de integração. Produzir relatório e fixtures anonimizadas em `fixtures/pluggy/` e `specs/pluggy/pilot.md`. Cobrir contas/cartões alvo, mês anterior e atual, consentimento, viradas de data, sinais, parcelas, paginação, cache e estimativa de volume. Usar documentação oficial, registrar lacunas e preparar as medições autenticadas da tarefa 5.1. _Requirements: 1.2, 2.1, 3.1_
- [x] **1.2 Interfaces e decisão de produto** — agente responsável pela integração. Fixar contratos em `packages/contracts/src/pluggy.ts` e export; mapear comandos suportados e versões da evidência/proposta, estados de cobertura, fonte da Home, estado da conferência e contratos do disparo privado, das rotas Web e do MCP. Fechar janela de observação, validade de propostas, escopo inicial do calendário e retenção. Definir roteiros de fixture para frontend/cron, mantendo ambos independentes da primeira conexão real. _Requirements: 1.1, 1.2, 2.1, 2.2, 2.3, 3.1_

**Checkpoint** — interfaces estáveis e cobertura do piloto registrada. Quando a conta real ainda estiver indisponível, desenvolvimento com fixtures pode seguir. Ativação da leitura direta aguarda o piloto.

## Fase 1 — Fundação em paralelo

- [x] **2.1 Adaptador Pluggy** — agente de integração. Possui `apps/web/src/server/pluggy/client/` e seus testes. Implementar autenticação, rotas de leitura, paginação, validação/normalização BRL, precisão de data, renovação da API key, timeout e 429. Testar cursor malformado/repetido, múltiplas páginas, token expirado, repasse de metadados e reconexão. _Requirements: 1.2, 2.1, 3.1_
- [x] **2.2 Persistência e proteção** — agente de dados. Possui schema Drizzle, migration/journal, grants, reset financeiro, repositório Pluggy e `apps/web/src/server/pluggy/secret.ts`. Implementar configuração cifrada, escopo por usuário, versão, vínculos, evidências, lease/checkpoint e decisão. Testar restrições, acesso pelo usuário de runtime, persistência cifrada e recuperação com a chave-mestra. Explicitar se configurações pessoais se preservam no reset e quais vínculos/evidências são removidos por dependerem do ledger. _Requirements: 1.1, 2.1, 2.2, 2.3_
- [x] **2.3 Motor de sugestões** — agente de domínio. Possui `packages/domain/src/pluggy-reconciliation.ts` e testes. Implementar tipo, valor, pesos, precisão temporal, conflito bilateral e sugestão explicável. Medir no corpus rotulado, inclusive coincidência de valor e data, horário ausente, reversões e tipos compostos. _Requirements: 2.2_
- [x] **2.4 Componentes de configuração e Home** — agente Web. Possui novos componentes `pluggy-settings.tsx` e `pluggy-dashboard.tsx`, com fixtures de contrato. Validar mobile e desktop, campo de chave sempre vazio, controle de conferência, ação Conferir agora, troca de origem mantendo o período e estados parcial, vazio, desatualizado, expirado e indisponível. Integrar ao Workspace na fase 3. _Requirements: 1.1, 1.2, 3.1_

**Checkpoint** — módulos passam isoladamente, grants validados em PostgreSQL e contratos sem campos secretos de leitura.

## Fase 2 — Casos de uso em paralelo

- [x] **3.1 API de configurações e conexões** — agente Web API. Possui rotas `api/integrations/pluggy/{settings,connections}/` e composição de configuração em `server/pluggy/configuration.ts`. Validar par e item do conector 200 e titular local por sessão, vincular/desvincular contas, ativar/pausar a conferência e retornar o estado da última rodada. Testar sessão, CSRF, no-store, payload, erro sanitizado, nova chave sem eco e invalidação de cache por revisão. _Requirements: 1.1, 1.2, 2.1_
- [x] **3.2 Leitura/proposta no MCP** — agente Hermes. Possui `apps/mcp/src/` e rotas explícitas de leitura/proposta em `api/v1/pluggy/agent/`. Ler pendências e registrar contexto versionado para revisão. Usar credencial e escopo read/propose dedicados ao job, rejeitados nas rotas financeiras genéricas, sem ampliar acesso de nenhum token legado. Possui o script de pré-execução do Hermes e sua configuração de cron, com agendamento 09:00 em America/Sao_Paulo, chamada autenticada do contrato de 3.3, allowlist, destino privado, retries e IDs estáveis. Testar perfil/cron bloqueado, falha do agente após a coleta, ausência de pendência e falha parcial. Só despertar o agente quando houver revisão a apresentar. Validar recusa de secret/configuração e ausência de confirmação pelo MCP. _Requirements: 1.1, 2.1, 2.3_
- [x] **3.3 Serviço de conferência acionado pelo Hermes** — agente de operação. Possui `server/pluggy/sync/`, `api/v1/pluggy/sync/` para a credencial exclusiva do script e `api/integrations/pluggy/sync/` para **Conferir agora** com sessão e CSRF. Processar observações e sugestões com lease por conexão e checkpoint durável por conta. Recusar disparos quando a conferência estiver pausada, recusar credencial de sync em qualquer outra rota e devolver resumo sanitizado. Validar atraso da fonte, retomada, mudança de configuração, concorrência cron/manual e conta com erro sem bloquear outras. Usar o contrato fixado em 1.2 para que 3.2 e 3.3 rodem em paralelo. _Requirements: 2.1, 2.2_
- [x] **3.4 API do dashboard externo** — agente de projeção. Possui `api/integrations/pluggy/dashboard/` e `server/pluggy/dashboard/`. Montar projeção efêmera com cache/coalescência, orçamento de chamadas e métricas de completude/latência. Validar mês anterior e atual, cobertura parcial, reautorização, dados anteriores identificados, calendário e zero gravações de extrato. _Requirements: 1.2, 3.1_

**Checkpoint** — rotas, cenário de restart, leitura da Home e disparo do Hermes funcionam com fixtures. A proposta fica fora do ledger.

## Fase 3 — Aprovação humana e integração da interface

- [x] **4.1 Decisão Web e impacto financeiro** — agente de domínio/API. Possui decisões em `api/integrations/pluggy/review/`, operações e testes do `FinanceService` em `packages/domain/src/index.ts` e a transação de persistência da decisão nos adapters Pluggy. Revalidar evidência, versão, escopo e payload e gravar decisão, vínculo e operação de domínio juntos. Testar disputa, replays, revisão obsoleta, cancelamento, confirmação de vínculo existente sem movimentação e retorno seguro quando a operação de correção não é suportada. Possui também a guarda do preview/commit nas entradas manuais/MCP em contas mapeadas. Testar os dois sentidos da chegada, com aviso e escolha explícita quando o registro manual vier depois da integração. Aplicar a regra quando a conferência estiver ativa e rever o snapshot quando a inclusão concorrente mudar a proposta. _Requirements: 2.2, 2.3_
- [x] **4.2 Tela de revisão** — agente de UX, em paralelo com 4.1. Possui `pluggy-review.tsx` e seus testes, usando fixtures do contrato fixado na fase 0. Comparar transações, pedir contexto, mostrar efeitos do preview e tratar mudança de versão, cancelamento, confirmação e reconexão. Validar foco, ações por teclado, mobile e desktop. Receber link privado do Hermes sem incluir credencial nem conteúdo financeiro na URL. _Requirements: 2.2, 2.3_
- [x] **4.3 Integrar Configurações e Home** — agente Web. Possui `workspace.tsx` e demais pontos compartilhados da UI. Colocar a seção Pluggy em Configurações e integrar o seletor **Marvin / Pluggy** ao cabeçalho da Visão geral. Preservar o mesmo período e manter o estado da conferência independente da fonte. Exibir indisponibilidade para o intervalo sem alterar a seleção. Ao mostrar Pluggy, desativar consultas e fallback da projeção local. Cancelar ou descartar resposta de fonte, período ou configuração anterior. _Requirements: 1.1, 1.2, 3.1_

**Checkpoint** — revisão Web e Home exercitadas com mock no navegador. Alterações de estado só aparecem com a fonte certa e aprovação tem prova de sessão humana.

## Fase 4 — Validação e operação

- [ ] **5.1 Teste integrado** — agente integrador, único dono dos pontos de composição que restarem. Verificar integração desativada, alternância de fonte com conferência ativa e pausada, rotação, reconexão, falha parcial, competição entre entrada manual/conferência e permissão do job Hermes. Verificar compras, receitas, transferência própria, cartão, estorno, pagamento parcial e idempotência com os testes existentes do ledger. Rodar testes dos workspaces, typecheck, lint, build, integração PostgreSQL e smoke HTTP/MCP. Com credencial de teste autorizada, validar primeiro no Sandbox. Em instalação autorizada, medir cobertura mensal por instituição, volume, latência e discrepâncias do extrato antes de liberar a visão Pluggy. Validar também uma rodada diária, idade da fonte, notificação privada e decisões auditáveis antes de habilitar a conferência. _Requirements: 1.1, 1.2, 2.1, 2.2, 2.3, 3.1_
- [x] **5.2 Operação e documentação** — agente de documentação/deploy, em paralelo com 5.1. Possui `.env.example`, Compose, `docs/{api,data-model,deployment,mcp}.md` e status do ADR. Descrever chave mestra, rotação/restauração, autorização, limite de cobertura, privacidade, configuração do cron no Hermes, pausa e execução manual. Registrar superfícies implementadas com base na verificação de 5.1 e deixar ativação do homelab para decisão explícita do mantenedor. _Requirements: 1.1, 1.2, 2.1, 2.3, 3.1_

**Checkpoint** — liberar cada recurso com a cobertura verificada, roteiro de pausa/rollback e sem dependência de IA nem da Pluggy para lançar manualmente.

## Evidências e pendências de ativação

- A suíte em PostgreSQL descartável verificou migrations, grants, checkpoints, confirmação concorrente, reset e preservação do ledger. O Chromium verificou os fluxos da Home e das Configurações em 390 px e 1440 px com APIs simuladas.
- A revisão confirma vínculos e inclusão simples. Itens sem classificação podem ser vinculados manualmente quando há candidato compatível. Substituição financeira e limpeza automática das evidências ficam para evolução. O script e a programação do Hermes estão preparados para configuração no host.
- A tarefa 5.1 segue aberta para a execução autenticada em Sandbox, medições por instituição e verificação do cron e da entrega em instalação autorizada.

## Grafo de dependências

Cada lista representa tarefas que podem começar juntas. O workspace dispõe de até três subagentes de pesquisa/execução simultâneos além do coordenador. Se houver quatro tarefas prontas, a próxima entra assim que houver vaga. Na fase 3, o agente de revisão escreve somente o componente próprio e o integrador da Home conecta só Configurações e dashboard. A montagem da revisão é feita após 4.2 pelo agente integrador em 5.1. Alterações em arquivos compartilhados na mesma fase exigem um único dono.

```json
{
  "waves": [
    {"id": 0, "tasks": ["1.1", "1.2"]},
    {"id": 1, "tasks": ["2.1", "2.2", "2.3", "2.4"]},
    {"id": 2, "tasks": ["3.1", "3.2", "3.3", "3.4"]},
    {"id": 3, "tasks": ["4.1", "4.2", "4.3"]},
    {"id": 4, "tasks": ["5.1", "5.2"]}
  ]
}
```

```mermaid
flowchart LR
  F0["Fase 0 · Piloto e contratos"] --> F1["Fase 1 · Cliente, dados, sugestões e componentes"]
  F1 --> F2["Fase 2 · Configuração, Hermes, coleta e projeção"]
  F2 --> F3["Fase 3 · Aprovação, revisão e Home"]
  F3 --> F4["Fase 4 · Validação e operação"]
```
