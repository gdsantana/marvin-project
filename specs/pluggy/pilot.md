# Piloto Meu Pluggy — Fase 0

> O acesso pessoal agora é feito pelo Pluggy Passport. Onde este documento cita o Dashboard, o conector 200 ou o fluxo Demo, vale o [ADR 0025](../../docs/adr/0025-pluggy-passport.md).

## Escopo e segurança

Este relatório usa exclusivamente dados sintéticos em `fixtures/pluggy/`. Não havia credencial Sandbox de teste expressamente provisionada; nenhuma autenticação, leitura autenticada ou mutação foi feita. O MCP Pluggy não estava disponível nesta sessão. Consultei a documentação oficial pública indicada no [design](design.md), incluindo itens, contas e listagem v2. Os exemplos reproduzem a forma documentada e não são capturas reais nem confirmam cada campo contra resposta live.

## Fixtures

- `fixtures/pluggy/items.json`: conexões saudável, parcialmente autorizada e vencida, com IDs/conector 200/status e timestamps.
- `fixtures/pluggy/accounts.json`: página de contas com conta corrente e cartão BRL, saldo bancário positivo, dívida do cartão positiva na fonte, datas de fechamento/vencimento e limite. O adaptador converte a dívida em saldo assinado negativo para o Marvin.
- `fixtures/pluggy/transactions-page-1.json` e `transactions-page-2.json`: resultados v2 em duas páginas da mesma conta bancária, com continuação opaca. Incluem virada de mês, data civil representada à meia-noite UTC, chegada tardia, estorno e débito para pagamento de fatura.
- `fixtures/pluggy/card-transactions.json`: extrato do cartão com compra, parcela e crédito de pagamento de fatura. Valores de compra no cartão seguem o sinal positivo documentado pela Pluggy.

Identificadores, titulares, documentos, valores e descrições são inventados. Os campos de pagamento e metadados de parcela servem como sinais de classificação, não como garantia de que todas as instituições preencham esses objetos. Sem uma resposta autenticada, não se mediram variações por instituição, cobertura real, horário de transação, sinais disponíveis, estabilidade de IDs, cache ou completude.

## Contrato documentado e diferenças verificadas

A documentação pública descreve `GET /items/{id}`, `GET /accounts?itemId=...` e `GET /v2/transactions?accountId=...`; a listagem v2 usa cursor e devolve `results`/`next`. A próxima página reutiliza a query devolvida em `next` para a mesma conta. O valor `null` encerra a leitura. Contas usam envelope/atributos de conta publicados, incluindo `type`, `subtype`, `currencyCode`, `balance` e `creditData`. Item traz conector, status e atualização.

A rota v2 documenta filtros inclusivos `dateFrom`/`dateTo` e `createdAtFrom` separado. Não se deve interpretar meia-noite UTC como horário real nem usar data de criação como data da operação. Transação de cartão, parcela, estorno, transferência própria e quitação de fatura requerem semântica; valor/sinal isolado não determina receita ou despesa. Para uso efetivo, remover ou minimizar dados pessoais e limitar campos retidos.

## Roteiro autorizado de medição

Com credencial Sandbox provisionada pelo mantenedor, executar somente leituras no Sandbox e guardar as respostas sanitizadas nestas fixtures, sem segredo, token, nome de pessoa, documento, número de conta ou descrição identificável. Registrar versão/data da documentação e por endpoint: quantidade de itens, contas e transações por conexão; cobertura de mês calendário anterior completo e mês atual por conta; contagem/valores agregados por dia e tipo comparados ao extrato sintético autorizado; primeira/última data, presença de data/hora, campos de sinal/parcela/estorno/pagamento, IDs repetidos, páginas e cursores.

Para estimar primeiro mês, medir páginas necessárias por intervalo/conta e extrapolar a mesma quantidade de chamadas GET para mês e número de contas planejados; separar POST de autenticação e chamadas à Pluggy para coleta de dados bancários. Para cota, inspecionar headers de limite/uso em cada resposta e registrar status 429 e Retry-After; a documentação consultada não fixa cota mensal de GET nem limite v2 confirmado. Para p95, fazer leituras repetidas somente no Sandbox, registrar duração monotônica por endpoint/página sem payload, calcular percentil 95 por endpoint e reportar amostra e janela. Para completude, comparar apenas agregados diários e contagens com extrato sintético autorizado, registrando ausências, atrasos, cobertura desconhecida e discrepâncias sem incluir dados sensíveis. Nenhum desses indicadores foi medido nesta tarefa.

## Pendências

Faltam credencial Sandbox provisionada, respostas oficiais autenticadas, validação de schema em runtime, paginação observada, limites/headers, latência p95, estimativa empírica de volume e comparação com extrato autorizado. Depois do Sandbox, a cobertura por instituição depende de um piloto separado com contas do titular em ambiente autorizado. Até esse piloto, a leitura direta fica desativada.
