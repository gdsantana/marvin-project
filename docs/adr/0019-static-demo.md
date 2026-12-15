# 0019 — Demonstração pública estática

Proposta para a [issue #43](https://github.com/gdsantana/marvin-project/issues/43).

## Contexto

Visitantes precisam experimentar consultas e registros sem cadastro, sem compartilhar lançamentos entre si e sem acessar a instalação pessoal.

## Decisão

Construir a demo com uma entrada Next.js separada, exportada em `/demo/` junto da landing. Cada documento cria seu próprio `FinanceService` com `MemoryRepository`. O painel usa os mesmos componentes e validadores de entrada e saída da Web. O Hermes simulado oferece cinco mensagens predefinidas e consulta os dados da aba. As duas escritas usam os contratos de transações com autoria Hermes e chaves de idempotência.

A exportação não inclui rotas de servidor, jobs, autenticação, PostgreSQL ou um cliente de IA. A aplicação privada mantém autenticação e persistência próprias. Não há parâmetro ou variável para desativar sua autenticação.

## Consequências

A navegação interna mantém os dados. Recarregar, restaurar ou completar 30 minutos recria a sessão com seis meses de exemplos relativos à data civil de São Paulo. Não há persistência entre abas. O ambiente demonstra a experiência do usuário, sem testar o transporte MCP ou a concorrência no PostgreSQL.
