# ADR 0025 · Acesso pessoal pelo Pluggy Passport

- Data: 2026-12-30
- Status: implementado no checkout. Falta a validação com credenciais reais.
- Altera: [ADR 0019](0019-meu-pluggy-open-finance.md), no acesso, na identidade das movimentações e nos conflitos
- Referências: [guia da API do Passport](https://passport.pluggy.ai/api-guide), [uso pessoal](https://docs.pluggy.ai/pt/docs/guides/meu-pluggy-personal-use)

## Contexto

A integração foi escrita para uma aplicação do Dashboard Pluggy com o conector MeuPluggy (200). O acesso pessoal passou para o Pluggy Passport. As credenciais vêm de **Acesso via API**, o Item ID de cada banco vem de **Conexões na API** e não há vínculo manual de conector. Cada conexão tem um Item ID próprio por aplicação. Uma nova autorização pode trocar os IDs do item, das contas e das movimentações.

A documentação não informa qual conector aparece em um item do Passport. Ela também avisa que o fechamento da fatura pode apagar uma movimentação e recriá-la com outro ID.

## Decisão

**Acesso.** O Marvin aceita o conector de qualquer banco, desde que a Pluggy informe `isSandbox: false`. Sem essa informação, a conexão aparece como não confirmada e não é lida. Itens Sandbox continuam restritos ao desenvolvimento. Trocar o Client ID não exige que a nova aplicação enxergue os itens antigos, mas pausa a conferência e desfaz os vínculos de contas. Cada conexão pode receber outro Item ID ou ser removida. O novo item precisa ter contas disponíveis. Os dois casos desfazem os vínculos de contas e preservam movimentações e decisões.

**Identidade.** A movimentação guardada é reconhecida pelo ID da Pluggy. Se ele mudar, vale o ID da instituição (`providerId`). Se um dos lados não tiver esse ID, data, valor e descrição precisam coincidir. Dois IDs diferentes da instituição nunca são a mesma movimentação. Se a movimentação guardada veio de outra conta bancária, o ID da instituição só vale com o mesmo valor, a mesma data e a mesma descrição. Uma descrição com CPF ou CNPJ mascarado não identifica a movimentação, porque duas pessoas ficam com o mesmo texto. Movimentações idênticas são pareadas uma a uma, para que uma segunda compra real continue sendo nova.

**Coleta.** Cada rodada lê por data (sete dias antes da última coleta completa até hoje), por criação e pelos IDs conhecidos. Movimentações futuras só entram no dia. Em uma coleta incompleta, um ID novo que possa ser uma movimentação ausente espera a próxima coleta completa. O checkpoint avança apenas quando a conexão está atualizada. Uma movimentação que o Marvin não consegue interpretar fica guardada com a conta, aparece em Configurações e é relida nas próximas rodadas. Enquanto ela puder ser a substituta de outra retirada, o Marvin não pergunta sobre a retirada. Se uma decisão for tomada durante a coleta, nada daquela conta é gravado e a próxima rodada lê de novo. Uma resposta vazia para uma conta com histórico conta como falha, porque a Pluggy devolve listas vazias quando a autorização termina.

**Fatura aberta.** Compra de cartão `PENDING` com data até hoje já aconteceu. Ela entra na conferência e nos totais com a situação `open_bill`.

**Quando perguntar.**

| Situação | Comportamento |
| --- | --- |
| Movimentação sem lançamento parecido | Pergunta se deve criar. |
| Lançamento parecido no Marvin | Pergunta se é o mesmo. Criar outro exige dizer que é outra movimentação. |
| Lançamento já vinculado a outra movimentação | Não é oferecido de novo. |
| Mudança de descrição, comerciante, fatura ou situação | Atualiza sem perguntar. |
| Mudança de valor | Pergunta outra vez. O vínculo é mantido. |
| Compra no cartão com valor diferente do lançamento | Oferece estornar o lançamento, com prévia, e criar outro com o valor do banco. |
| Conta bancária vinculada a outra conta do Marvin, com lançamento na anterior | Pergunta o que fazer com o lançamento antigo antes de permitir outro. |
| Movimentação retirada volta com outra data, sem ID da instituição | Oferece o lançamento que já existe, até 45 dias de diferença. |
| Lançamento vinculado foi estornado | A movimentação volta para a fila. |
| Banco retirou uma movimentação sem lançamento | Sai da fila. |
| Banco retirou uma movimentação com lançamento | Aguarda três dias, porque ela pode voltar com outro ID, e pergunta uma vez. |
| Tipo não informado (Pix, TED, boleto) | Pergunta se é receita ou despesa. Transferência, pagamento de fatura e estorno são lançados em Transações e vinculados. |

O Marvin nunca estorna nem altera um lançamento sem confirmação. O Hermes sugere o contexto de uma pendência uma única vez e não confirma decisões.

## Consequências

- Um lançamento pode ter uma movimentação bancária em cada conta. Uma transferência entre duas contas vinculadas tem as duas pontas conferidas.
- Uma movimentação que o Marvin não consegue interpretar precisa ser conferida no extrato e registrada em Transações.
- Movimentações com CPF ou CNPJ na descrição e sem `providerId` voltam para a fila depois da troca do Item ID.
- O estorno de uma compra no cartão entra na fatura atual, mesmo que a compra esteja em outra. O lançamento estornado e o estorno não são oferecidos a outras movimentações.
- Uma compra que já tem estorno no Marvin não é estornada pela revisão, porque esse estorno também pode ser uma movimentação do banco. A pessoa compara com o extrato e descarta a pendência.
- Parcelas não são vinculadas à compra parcelada. A Pluggy não informa o que une as parcelas nem o valor total.
- Se o banco não informar `providerId` e mudar data, valor ou descrição, a movimentação volta como nova. O lançamento existente só aparece como candidato se o valor for o mesmo ou se data e descrição forem próximas.
- Adiar tira a pendência da fila por sete dias. Ela volta antes se o valor mudar ou se o banco retirar uma movimentação já lançada.
- A leitura diária funciona sem webhook. O aviso opcional da Pluggy está no [ADR 0026](0026-public-pluggy-webhook.md).
