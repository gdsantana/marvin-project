# ADR 0001 — Separar caixa, posições e avaliações de investimentos

- Data: 2026-10-25
- Status: aceito. Caixa, aportes, devoluções e abertura por classe implementados na migration 0009 e nos fluxos existentes de contas, transferências e resumo.

## Contexto

O modelo atual deriva saldos monetários de `accounts` e `account_entries`. Tratar compras de ativos como despesas, resgates integrais como receitas ou o valor da carteira como caixa disponível distorceria orçamento e patrimônio.

## Decisão

Preservar o livro monetário existente. A conta `investment` representará caixa disponível; lotes e operações representarão posições e custo de aquisição; avaliações históricas representarão valor patrimonial sem movimentar dinheiro. Instituições agrupam contas; ativos são instrumentos, com classificação independente de categorias financeiras. Condições de renda fixa variáveis pertencem ao lote/aplicação.

Aportes reutilizarão transferências próprias. Compras transformarão caixa em posição. Saídas liberarão custo e separarão principal, resultado, taxas e impostos. Operações e consumo de lotes terão vínculos auditáveis com transações e caixa, atomicidade, idempotência e controle de concorrência. O patrimônio incluirá caixa e posições uma vez, mais passivos assinados, com FX explícito para consolidação.

A extensão seguirá as fronteiras existentes: contratos públicos, domínio financeiro e portas, persistência no DB, composição/API no web e MCP como adaptador HTTP autenticado. Não haverá acesso direto ao PostgreSQL pelo MCP nem cálculo financeiro no agente.

## Alternativas consideradas

- Guardar todo o patrimônio no saldo da corretora: confunde liquidez e posição, e facilita dupla contagem.
- Tratar aplicações/resgates como despesa/receita integral: infla fluxos econômicos e perde o custo do principal.
- Usar avaliações para alterar caixa: transforma valorização não realizada em recebimento fictício.

## Consequências e limites

Será necessário conciliar caixa, custo e avaliação na mesma data, preservar alocações entre operações e lotes e estender os contratos de transação antes de implementar. Não há garantia de schema final sem ajustes: o objetivo é extensão compatível, com migrations futuras revisadas, preservando histórico e sem reformular as fronteiras atuais.

Método de custo, valorização, reconhecimento de rendimentos, eventos corporativos, taxas/impostos e liquidação permanecem abertos em [docs/data-model.md §17](../data-model.md#17-investimentos). Essas decisões abertas se aplicam à evolução para operações por ativo.


## Primeiro recorte da issue #25

A primeira entrega acompanha dinheiro enviado para corretoras e o valor já
investido na abertura. Uma instituição pode ter contas bancárias e contas de
investimento. A área Investimentos consolida as contas de corretora e permite
consultar cada uma delas.

| Informação | Origem | Apresentação |
|---|---|---|
| Caixa na corretora | Saldo inicial em dinheiro e movimentações da conta `investment` | Dinheiro disponível na corretora |
| Valor já investido na abertura | Soma dos valores informados por categoria em cada conta de investimento | Total e distribuição de abertura, com consulta consolidada ou por conta |
| Aportes do período | Transferências efetivas de contas bancárias para contas de investimento | Quantidade e soma dos aportes, com filtro por período e corretora |
| Devoluções de caixa | Transferências efetivas de corretoras para contas bancárias | Saídas de investimento apresentadas separadamente |

O registro de aporte reutiliza a transferência atômica e idempotente da API.
A origem perde e o destino recebe o mesmo valor em centavos de BRL. O tipo e
a direção das contas identificam o aporte na interface e nos relatórios. A
movimentação entre duas corretoras fica fora do total aportado. Correções
seguem o fluxo existente de reversão e substituição. O resumo mensal distingue
saldo bancário disponível, caixa na corretora, aportes e despesas. A referência
de abertura tem data própria e não entra no caixa, no fluxo do mês ou em
indicadores que impliquem avaliação atual da carteira.

### Distribuição da carteira na abertura

Ao criar uma conta de investimento, a pessoa pode informar quanto já tem
aplicado por categoria, como renda fixa, ações e fundos imobiliários. O
preenchimento é opcional e aceita um valor positivo em centavos de BRL por
categoria escolhida. A abertura usa um catálogo local de categorias de
investimento e dispensa o cadastro de instrumentos individuais. Cada valor
corresponde a uma só categoria, e o total é a soma dessas linhas.

O dashboard apresenta um gráfico de pizza intitulado **Distribuição da
carteira na abertura**, com valor e percentual por categoria. Na visão
consolidada, soma primeiro os valores da mesma categoria nas contas
selecionadas e divide cada soma pelo total investido na abertura dessas
contas. A legenda informa que os dados correspondem às datas de abertura,
que podem variar por conta. Caixa disponível, aportes posteriores e devoluções
de caixa ficam fora desse cálculo. Sem valores informados, o painel indica
que a distribuição de abertura ainda não foi cadastrada. Web e MCP usam a
mesma estrutura na API para registrar e consultar os valores de abertura.

A abertura é gravada com a conta, na mesma operação idempotente, como um
mapa de centavos por classe. A data de referência é a data de abertura da conta.
O resumo compartilha a leitura transacional de contas e lançamentos e apura o
saldo de corrente e poupança à parte. A série mensal mantém seus campos
existentes. O resumo do intervalo traz as totalizações consolidadas e por
corretora, com saldos na data de corte e contagens de lançamentos efetivos.

Web e MCP compartilham a mesma validação e persistência por meio da API HTTP.
O MCP consulta as contas antes de registrar o aporte, confirma a origem ou o
destino quando houver dúvidas e usa a mesma chave de idempotência ao repetir
uma requisição.

### Posições manuais ao longo do tempo

A migration 0011 acrescenta registros por corretora e data, com o caixa
informado no extrato e os valores aplicados por categoria. Abertura pode
servir de primeira referência. Web e MCP usam a mesma API. As correções
acrescentam uma versão e preservam o registro anterior. O domínio calcula
variação para categorias conhecidas nas duas datas e patrimônio quando
todas as classes foram preenchidas. Esses valores independem do livro de
movimentações. Rentabilidade por classe depende de fluxos por categoria,
como compras e vendas, que ainda pertencem à evolução de operações.

### Evolução para ativos

O catálogo local poderá guardar nome, identificador e classe do ativo.
A classificação é própria do catálogo, com exemplos em [modelo de dados
§17.3](../data-model.md#173-classificação-extensível). Ao receber um pedido com
ativo, Web e MCP consultam o catálogo. Um ativo identificado de forma inequívoca
reutiliza sua classe cadastrada. Um ativo novo exige nome e classe confirmados,
e uma classe nova segue o mesmo fluxo validado. A política para um aporte
confirmado com ativo ainda incompleto fica pendente.

O cadastro de um ativo pode ser editado a qualquer momento, inclusive depois de
registrar compras. Uma correção de classe ou tipo mantém o identificador do
ativo e os vínculos com operações, lotes e posições. A atualização valida a
combinação entre classe e tipo e registra quem alterou, quando e quais eram os
valores anteriores. As próximas consultas na Web e pelo MCP usam a classificação
corrigida. Por exemplo, após corrigir um ETF cadastrado como ação, as compras
já vinculadas continuam acessíveis e um novo registro reutiliza o mesmo ativo.

O vínculo com o ativo deve pertencer à operação de compra. O aporte move
dinheiro entre contas e uma ou mais compras podem usar o caixa resultante.
Quando o usuário disser “aportei comprando ações do Banco do Brasil”, a API
poderá registrar os dois passos na mesma transação de banco, com a mesma
chave de idempotência. Uma compra feita com caixa que já estava na corretora
registra somente a operação de compra. Custos, lotes, resgates, rendimentos,
valorização e precisão de quantidades continuam sujeitos às decisões de §17.7.

Issue: [#25](https://github.com/gdsantana/marvin-project/issues/25).
