# ADR 0018 — Usar um ciclo financeiro na Home

## Status

Aceito para a implementação da [issue #52](https://github.com/gdsantana/marvin-project/issues/52).

## Decisão

Nomear o ciclo pelo mês de término e usar a data civil de São Paulo para localizar o ciclo atual. O dia inicial varia de 1 a 31 e é limitado ao último dia disponível do mês. Cada intervalo termina na véspera do próximo início.

Guardar o dia inicial e o modo de visualização no perfil web. A migration 0010 usa os padrões dia 1 e mês calendário e limita as alterações da aplicação às colunas de preferência.

Em Configurações, a pessoa pode escolher um cartão para sugerir o dia seguinte ao fechamento cadastrado. Fechamento no dia 31 sugere início no dia 1. A prévia usa o ciclo atual e o dia só vira preferência após salvar.

A Home usa um ciclo global para consultar a projeção econômica existente. Compras e estornos seguem a data reconhecida no relatório. As parcelas e os pagamentos continuam nos fluxos de faturamento e caixa. O backend agrupa a série em uma leitura, com os mesmos limites exibidos na interface.

Atualização de 25/12/2026: a API devolve a preferência também ao bearer do MCP, para que o Hermes use o mesmo ciclo do painel. A alteração continua restrita à sessão web.

## Consequências

Alterar o dia recalcula os intervalos exibidos inclusive para ciclos históricos. Cada cartão mantém seu próprio calendário. Caso a visualização passe a exigir competências por cartão, essa perspectiva precisará de uma regra de relatório própria.
