# ADR 0017 — Dívida de abertura na fatura do cartão

- Data: 2026-11-26
- Status: implementado

O saldo inicial negativo de um cartão novo representa apenas a dívida da
fatura vigente na data de abertura. A criação usa as mesmas regras de ciclo das
compras, inclusive no dia do fechamento. Compras posteriores somam seus itens
normalmente, e a dívida de abertura não é repetida em outros ciclos.

O vínculo é um valor positivo na fatura, sem transação, alocação de categoria
ou movimentação adicional. Total, previsão, situação derivada e limite de
pagamento consideram esse valor. Pagamentos reduzem o restante na mesma fatura;
o saldo inicial continua sendo a base do saldo patrimonial.

Cartões existentes exigem confirmação explícita do valor ainda pendente e da
fatura aberta. A seleção automática usa a fatura aberta com lançamentos mais
antiga cujo ciclo já começou. Sem ela, usa o ciclo vigente no fuso do cartão. A API
limita o valor à dívida de abertura e permite apenas um vínculo por cartão.
Não há atualização automática de cartões existentes. Correções de saldo
continuam sem reescrever faturas (ADR 0015); ajustes mensais continuam
reservados a cobranças ainda não registradas no passivo (ADR 0014).

A consulta de contas sinaliza cartões ativos com saldo inicial negativo e
sem vínculo, considerando todo o histórico de faturas. Essa indicação abre
o fluxo de confirmação existente na Visão geral e em Faturas e fica disponível
ao Hermes em `get_accounts`.

Quando nenhum cartão está elegível, o modal indica o saldo de abertura de
cartões sem dívida cadastrada e identifica cartões com dívida já vinculada.
O modal oferece acesso à correção de saldo inicial quando há cartão ativo
com saldo de abertura zero ou positivo.

No modal de vínculo, o botão **Usar valor inicial inteiro** preenche o valor
absoluto do saldo inicial do cartão. O campo aceita edição e a confirmação é
necessária para vincular o valor preenchido.

É possível mover um vínculo isolado para uma fatura aberta anterior do mesmo
cartão que já tenha lançamentos. A fatura de origem deve estar aberta e sem
itens ou pagamentos. A operação move o valor integral em uma única transação.
O ciclo de origem fica disponível para receber compras futuras e só volta a
aparecer na listagem quando tiver movimento.

Com motivo explícito, a origem pode ter itens e o destino pode ser uma fatura
anterior fechada, inclusive de um ciclo anterior à data de abertura do cartão
no Marvin. A origem continua aberta e ambas devem estar sem pagamentos.
A correção conserva o valor, o fechamento e os itens das duas faturas.
O registro de idempotência guarda o motivo, o valor, as duas referências e o
instante da correção na mesma transação.
