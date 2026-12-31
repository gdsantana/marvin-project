# ADR 0027 — Espaços financeiros pessoais e compartilhados

Aceita em 25/12/2026. Implementa a [issue #9](https://github.com/gdsantana/marvin-project/issues/9) e substitui as restrições de conta única dos ADRs 0004 e 0011.

## Contexto

O login identificava uma pessoa, mas os dados financeiros não tinham dono: qualquer conta autenticada veria tudo. Para mais de uma pessoa usar a instalação, cada registro precisa pertencer a um conjunto de participantes, e a autorização precisa valer também para identificadores conhecidos, relatórios, Pluggy, eventos e MCP.

## Decisão

**Espaço.** Um espaço reúne contas, categorias, lançamentos, faturas, investimentos e conferências. Cada pessoa começa com um espaço próprio e pode criar outros. Contas e lançamentos não passam de um espaço para outro.

**Papéis.** Todo espaço tem uma única pessoa na administração.

| Papel | Consultar | Lançar e configurar finanças | Renomear, convidar, alterar papéis e remover |
| --- | --- | --- | --- |
| `owner` (Administração) | Sim | Sim | Sim |
| `editor` (Edição) | Sim | Sim | Não |
| `viewer` (Somente leitura) | Sim | Não | Não |

**Isolamento no PostgreSQL.** As 25 tabelas financeiras e da Pluggy recebem `space_id` e Row-Level Security. A policy compara a linha com `app.space_id`, definido só dentro da transação. Sem espaço definido, nenhuma linha aparece ou é gravada. As chaves estrangeiras entre essas tabelas incluem `space_id`, pois a verificação de FK ignora RLS. Chaves de idempotência valem por espaço.

**Ponto único de entrada.** `runInFinanceSpace` define o espaço, confere na mesma transação a participação e o papel e abre a transação como somente leitura para `viewer`. Depois que a transação termina, a conexão recusa consultas que ainda restem dela, para que não rodem no espaço de outra requisição. A aplicação recusa uma conexão que ignore RLS, como superusuário ou dono das tabelas.

**Requisições.** A Web indica o espaço em `X-Finance-Space`; sem o cabeçalho, vale o espaço próprio. Um espaço inexistente e um alheio têm a mesma resposta. A escolha fica na aba do navegador desde a abertura, então trocar de espaço em uma aba não muda as outras. A troca recarrega a página. Se a lista de espaços não carregar, um espaço diferente do próprio fica somente para consulta até a confirmação. O espaço próprio é o primeiro que a pessoa administrou; um espaço recebido depois não o substitui.

**Serviços.** Os tokens do MCP e do agente da Pluggy atuam em um único espaço, o da conta proprietária da instalação. `SERVICE_SPACE_ID` escolhe outro do qual ela participe. O cliente MCP não escolhe espaço por parâmetro ou cabeçalho.

**Contas.** O operador cria, desativa e reativa contas por comando no servidor. Não há cadastro público. O convite expira em sete dias e tem a mesma resposta para usuário existente ou não.

**Saída e revogação.** A remoção espera as gravações da pessoa já iniciadas e vale para todas as seguintes, sem encerrar a sessão. Convites pendentes para ela no espaço são apagados. Lançamentos e autoria ficam no espaço. Remover, desativar ou passar alguém para somente leitura desliga a conciliação Pluggy dela e libera as contas que acompanhava.

**Pluggy.** Credencial, conexões e fila pertencem à pessoa dentro do espaço. Uma conta do Marvin é acompanhada por uma só pessoa por vez. A leitura diária e os avisos da Pluggy atendem todas as pessoas com conciliação ativa, cada uma com a própria credencial. A resposta da rota agendada trata só do espaço das integrações, o único que o agente vê.

**Administração sem acesso.** O operador transfere a administração por comando quando quem administra não usa mais a instalação. Quem administrava continua com edição e mantém um espaço próprio. Os espaços da conta proprietária não são transferidos, porque as integrações dependem deles.

**Login.** O limite passa a cinco tentativas por usuário e trinta no total por 15 minutos, para que erros de uma pessoa não bloqueiem as demais.

## Alternativas

- **Filtrar por espaço em cada consulta:** uma consulta esquecida vazaria dados. RLS mantém a regra em um lugar.
- **Um schema ou banco por espaço:** multiplicaria migrations, backups e conexões para uma instalação doméstica.
- **Token MCP por pessoa:** exige emissão, rotação e revogação próprias. Fica para quando mais de uma pessoa usar o agente.

## Consequências

- Os dados existentes passam ao espaço da conta proprietária sem `UPDATE`; saldos, vínculos, histórico e idempotência são preservados.
- `DATABASE_URL` precisa usar `marvin_app`. Conexões administrativas deixam de funcionar na Web.
- A migration exige a versão correspondente da Web. Uma versão anterior não define o espaço e deixa de enxergar os dados.
- Tabelas financeiras novas precisam de `space_id`, RLS e FKs compostas. Um teste reprova tabelas novas sem `space_id`. O schema Drizzle não declara `space_id`: o banco o preenche.
- Escritas registram o usuário Web nas revisões. Revisões antigas mantêm `local-user`.

## Fora do escopo

Excluir espaços, transferir a administração pela interface, mover dados entre espaços, notificar convites fora da interface e consolidar relatórios de vários espaços.
