# ADR 0019 — Integrar Meu Pluggy com conferência e leitura direta

- Data: 2026-12-05
- Status: MVP implementado no checkout. Piloto autenticado e ativação pendentes. Acesso, identidade e conflitos alterados pelo [ADR 0025](0025-pluggy-passport.md).
- Referências: [issue #40](https://github.com/gdsantana/marvin-project/issues/40), [desenho e pesquisa](../../specs/pluggy/design.md), [plano por fases](../../specs/pluggy/tasks.md)

## Contexto

O Meu Pluggy disponibiliza dados bancários para uso pessoal e coleta atualizações a cada 24 horas. O Marvin já tem um ledger manual, com regras próprias para pagamentos de fatura, transferências e parcelamentos. O mesmo evento pode chegar pelos dois fluxos em dias diferentes. O Dashboard também precisa atender quem quer consultar dados importados da fonte sem lançar cada compra.

## Opções avaliadas

- Importar diretamente no ledger. Preservaria um modelo único de leitura, mas exigiria classificar e reconstruir eventos complexos antes de gravar. Atraso e imprecisão podem duplicar compras e alterar saldos.
- Usar a Pluggy somente como leitura no dashboard. Reduz persistência e oferece onboarding simples, mas não resolve a conferência de lançamentos manuais.
- Oferecer seleção de fonte na Home e conferência independente. Permite comparar as duas fontes no mesmo período e confirmar por operação qualquer inclusão ou correção do ledger.
- Preservar apenas o fluxo atual. Mantém as dependências atuais e deixa a conferência com o usuário.

## Decisão

Adicionar **Marvin / Pluggy** à Visão geral, com o mesmo período nas duas fontes. A Home consulta dados externos por API dedicada e cache em memória. A ativação da conferência fica em Configurações e independe da fonte exibida.

Um cron Hermes dispara a conferência às **09:00 em America/Sao_Paulo**. O pré-script chama o Marvin com credencial limitada. O Marvin consulta a Pluggy, compara os lançamentos e prepara pendências. O agente pede contexto quando houver revisão e encaminha o preview para aprovação em sessão Web autenticada.

A credencial da aplicação fica cifrada no PostgreSQL com chave do runtime Web fora do banco. Somente a Web cadastra, rotaciona e usa a credencial. O plano pessoal usa `itemId` explícito de cada conexão do conector MeuPluggy. Deploy privado e polling diário seguem a topologia atual.

O adaptador Web também aceita itens marcados como Sandbox somente em desenvolvimento com ativação explícita. Esses itens usam o fluxo de leitura e conferência existente. Consulte a [configuração local](../deployment.md#pluggy-bank-sandbox-em-desenvolvimento).

## Consequências e revisão

O ledger continua sendo a fonte contábil da visão Marvin. Se o Hermes ficar offline, o disparo manual ou a próxima rodada retoma do checkpoint. A visão externa depende da disponibilidade, cobertura e semântica da origem. A ficha de decisão dá autoria e idempotência ao commit. O cache efêmero começa sujeito à validação de cobertura, latência e taxa de requisições. Rever a política de leitura se o piloto com extratos revelar lacunas materiais no mês completo ou se a carga/latência tornarem a recarga sem cópia persistente inviável. Reavaliar webhooks se o polling de entradas novas e a releitura de IDs conhecidos forem insuficientes para lidar com mudanças históricas.
