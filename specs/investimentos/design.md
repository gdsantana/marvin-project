# Investimentos por ativo e por compra

**Desenho funcional · 15/12/2026.** Complementa o [ADR 0001](../../docs/adr/0001-investment-accounting.md) e o [modelo de dados, §17 e §23](../../docs/data-model.md). O §24 descreve a implementação por eventos. Os extratos anteriores permanecem disponíveis.

## O que a pessoa vê

Em **Investimentos → Registrar compra**, a pessoa escolhe a conta de custódia e busca o ativo. Se o ativo já existir, a tela recupera emissor, classe, tipo e identificação da emissão. A compra abre um lote com condições próprias. Uma segunda compra do mesmo título preserva o primeiro lote.

| Etapa | Exemplo fictício | Regra |
|---|---|---|
| Origem do dinheiro | Banco A → Corretora B | Escolher entre usar caixa disponível, vincular aporte existente ou fazer novo aporte junto com a compra. Uma transferência isolada continua possível. |
| Ativo | Renda fixa → CDB → CDB IPCA Série X | Selecionar o Banco C como emissor. Custodiante e emissor podem coincidir. Aceitar código de emissão ou ISIN quando disponível. |
| Aplicação | 10/01/2026 · R$ 10.000 · carteira estratégica | Informar contratação, início da remuneração, liquidação, quantidade e, quando disponível, preço unitário. Escolher carteira estratégica ou reserva de emergência. |
| Condições | IPCA + 7,00% a.a. · vencimento em 10/01/2030 | Informar modalidade, indexador, taxa, base de dias, liquidez, carência e calendário de juros ou amortizações conforme documento. |
| Confirmação | R$ 10.000 transferidos e R$ 10.000 aplicados | Mostrar o efeito no banco, no caixa da corretora e no lote. Exibir custos separados. Confirmar antes de gravar. |

Na carteira, navegar de **finalidade → classe → ativo → compras**. Filtrar por custodiante, emissor e vencimento. Exibir por lote o principal remanescente, a taxa de aquisição, o valor na curva, o valor de mercado com data e fonte, os pagamentos recebidos e o resultado realizado. Mostrar “Sem avaliação” quando faltar preço. Permitir **Atualizar avaliação**, **Registrar pagamento**, **Vender ou resgatar** e **Reclassificar** separadamente.

A classificação da reserva continua independente da classe. Uma reclassificação transfere a parcela identificada, seu custo e a avaliação correspondente entre finalidades, preservando a compra original e o patrimônio. O histórico anterior à mudança mantém a finalidade vigente na época. A alocação estratégica exclui a reserva. A cobertura usa as categorias escolhidas nos seis meses civis fechados. Exibir separadamente a parcela com disponibilidade imediata confirmada. Uma cotação isolada não comprova liquidez.

## Identidade e histórico

~~~mermaid
erDiagram
  INSTITUICAO ||--o{ ATIVO : emite
  INSTITUICAO ||--o{ CONTA : custodia
  CONTA ||--o{ LOTE : mantem
  ATIVO ||--o{ LOTE : identifica
  COMPRA ||--|{ LOTE : origina
  LOTE ||--o| CONDICOES_RENDA_FIXA : possui
  LOTE ||--o{ AVALIACAO : recebe
  LOTE ||--o{ ALOCACAO_SAIDA : fornece
  SAIDA ||--|{ ALOCACAO_SAIDA : consome
~~~

- **Ativo** guarda nome, classe, tipo, moeda, emissor e identificação da emissão. Em renda fixa, validar a série, o vencimento e as condições comuns da emissão quando conhecidos. Não unir títulos apenas por nome ou por banco. Permitir outros emissores, como o Tesouro Nacional, e dispensar emissor quando o tipo não se aplicar.
- **Lote** identifica a aquisição, a conta, as datas, a finalidade, o valor pago, o custo e a quantidade original. Os saldos remanescentes derivam dos eventos. Guardar o documento de referência e a origem dos valores. Uma abertura importada não cria aporte nem compra fictícia. Um débito de conciliação exige confirmação do excesso de caixa já aplicado no extrato de origem.
- **Condições da renda fixa** preservam a regra de remuneração da emissão e a taxa negociada na aquisição. Na compra de um título já emitido, a taxa implícita no preço pago pode diferir do cupom. Registrar cada uma com sua unidade. Correções geram versões auditáveis.
- **Avaliação** guarda lote, data e hora, fonte, quantidade coberta, moeda, base (curva ou mercado), preço unitário ou valor total, bruto ou líquido e taxa de mercado opcional. Uma avaliação indicativa difere de uma oferta executável. Preservar as anteriores e nunca substituir as condições da compra.
- **Operações** registram compra, juros, amortização, venda, resgate e vencimento, com data econômica e liquidação. Uma saída pode consumir vários lotes. Cada parcela identifica lote, quantidade ou principal baixado, custo liberado e valores correspondentes.

## Como registrar a remuneração

| Oferta | Dados estruturados da compra |
|---|---|
| Prefixado a 12% a.a. | Taxa anual fixa de 12% |
| 110% do CDI | Indexador CDI e participação de 110% |
| CDI + 1,5% a.a. | Indexador CDI e adicional anual de 1,5% |
| IPCA + 7% a.a. | Indexador IPCA e adicional real anual de 7% |

Manter o texto original do contrato junto dos campos estruturados. Distinguir participação no índice, adicional anual, convenção de capitalização, base de dias e defasagem do índice. Taxas, preços unitários e quantidades usam decimais exatos. Totais monetários usam centavos inteiros de BRL.

**Rendimento contratado** é a regra e o cronograma de pagamentos acordados. Guardar também valores fixos em reais quando explicitamente previstos. Uma projeção da corretora deve ter data, premissas e origem próprias. Para IPCA + 7%, a inflação futura é desconhecida. O Marvin não deve preencher um valor nominal garantido nem calcular o retorno somando percentuais. Juros recebidos, valorização acumulada e projeção até o vencimento aparecem em campos distintos.

## Exemplo de marcação a mercado e venda

Valores ilustrativos independentes, sem precificação automática. Para um título negociável, a [explicação do Tesouro Direto](https://tesourodireto.com.br/sobre-o-tesouro/regras-e-regulamento) mostra a relação entre preço e taxa de mercado. A possibilidade e as condições de saída dependem do instrumento.

| Evento | Registro | Efeito |
|---|---|---|
| Compra de 10 unidades a R$ 1.000 | Taxa de aquisição IPCA + 7,00% a.a. | Caixa diminui R$ 10.000 e o lote registra custo de R$ 10.000. |
| Extrato posterior | Na curva R$ 10.400. Mercado IPCA + 7,15% a.a. e preço de R$ 1.020 por unidade | Valor de mercado R$ 10.200. Diferença de −R$ 200 frente à curva e ganho não realizado de R$ 200 frente ao custo. Nenhum recebimento. |
| Venda de 4 unidades a R$ 1.015 | Bruto R$ 4.060, taxa R$ 10, imposto informado R$ 5 | Na liquidação entram R$ 4.045. Custo liberado R$ 4.000, resultado bruto R$ 60 e líquido R$ 45. |
| Após a venda | 6 unidades com custo remanescente de R$ 6.000 | Se o preço unitário de R$ 1.020 ainda for válido, a posição vale R$ 6.120. Não reutilizar o total das 10 unidades. |

O exemplo usa um lote homogêneo sem cupons ou amortizações anteriores. A taxa de mercado de 7,15% foi escolhida para ilustrar uma mudança de cotação. O preço vem de uma observação separada. Uma nova compra a essa taxa abre outro lote. Uma venda usa o preço efetivamente negociado. Resgate contratual antecipado, venda a terceiro e vencimento são operações distintas. Registrar restrições de negociação e prazo de liquidação sem presumir que todo CDB ou LCI pode ser vendido.

## Regras de integração e conciliação

1. **Aporte e compra.** Vincular uma transferência a uma ou mais compras sem repetir o caixa. Se a instrução for conjunta, validar tudo antes de gravar e usar uma transação idempotente. Se faltar a identificação do ativo, pedir confirmação antes da operação composta.
2. **Patrimônio.** Somar saldos monetários assinados e posições uma vez. Usar o valor informado ou, na compra, o bruto aplicado até o próximo reajuste confirmado. Uma cotação só altera esse valor com confirmação explícita. Mostrar a curva em paralelo. Se só houver curva, sinalizar ausência de mercado. Não somar as duas avaliações nem acrescentar rendimentos já incorporados. Distinguir totais parciais de totais completos.
3. **Saída.** Registrar o valor efetivo, o principal, os juros, taxas e impostos. Abater o custo liberado e descontar cada encargo uma vez. Conciliar pagamentos anteriores para evitar reconhecer juros duas vezes. Proteger saldos contra vendas simultâneas. Até haver regra para valores pendentes, limitar a gravação a operações já liquidadas.
4. **Transição.** Escolher uma data de corte por conta. Conciliar o caixa e os valores por classe e finalidade na mesma base de avaliação. Exemplo de R$ 30 mil em renda fixa na reserva com R$ 20 mil identificados em CDB deixa R$ 10 mil sem detalhamento. Identificar o CDB substitui essa parcela do agregado. Rejeitar excesso ou divergência sem correção confirmada. Preservar o histórico anterior. Após o corte, usar os extratos agregados para conferência, sem sobrescrever lotes ou reaplicar movimentações.
5. **Web e Hermes.** Compartilhar contratos tipados, validação e cálculos no domínio. O MCP usa a API autenticada para procurar o ativo, simular e confirmar a compra, consultar lotes, registrar avaliações e liquidar saídas. Uma fala como “agora está em IPCA + 7,15%” exige distinguir cotação, nova compra ou correção. Não inferir venda, preço, vencimento ou taxa. Toda escrita registra autoria, origem, datas e chave de idempotência.

## Cenários de validação

1. Catálogo, condições por compra, finalidade e conciliação de abertura. Validar duas compras do mesmo ativo com taxas distintas, duas instituições com papéis diferentes e reclassificação sem alteração patrimonial.
2. Compra com ou sem aporte e avaliações manuais. Validar repetição idempotente, ausência de cotação, taxas diferentes da emissão e preservação do contrato após nova avaliação.
3. Pagamentos e saídas parciais ou totais. Validar ganho e perda, vendas concorrentes, amortização, cupons, impostos informados, resíduos de centavos e encerramento do último lote.

A pessoa escolhe os lotes na saída. O custo inclui os custos de compra e é liberado proporcionalmente à quantidade, com o resíduo na última saída. Juros são reconhecidos no recebimento. Informe o saldo após o pagamento para evitar contar o cupom duas vezes. Taxas e impostos da liquidação são descontados uma vez. O último valor informado permanece até atualização. Cotações automáticas, projeção de índices e cálculo tributário ficam fora desta versão.
