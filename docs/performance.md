# Padrão de desempenho

Como manter o carregamento do painel e do MCP no nível do [ADR 0023](adr/0023-bulk-reads-and-combined-endpoints.md), e como verificar isso.

## Regras para novas telas, rotas e ferramentas

1. **A tela abre com os dados.** Inclua o que ela precisa em `initialPaths` (`workspace-queries.ts`). O componente começa com `initial(path)` e só pede de novo se `takeInitial(path)` for falso. Meta: nenhuma chamada na abertura. O servidor só prepara dados para quem participa de um único espaço, porque a escolha do espaço fica na aba do navegador.
2. **Uma tela ou análise, uma rota.** Combine leituras em uma rota que use um único snapshot, em vez de somar requisições.
3. **O número de consultas SQL não depende da quantidade de linhas.** Use portas em lote (`history.load`, `reporting.load`, `statements.details`). Não consulte o banco dentro de um laço sobre lançamentos, contas ou faturas.
4. **Limite a leitura ao período.** Só carregue o histórico completo quando a pessoa pedir algo que dependa dele.
5. **Leituras independentes vão juntas.** Use `Promise.all` dentro da mesma transação somente leitura.
6. **JavaScript por tela.** Use `next/dynamic` por tela, não por gráfico. Se a tela que vem pronta do servidor usa `useId` (abas e diálogos do Base UI, por exemplo), use `React.lazy` com `Suspense`: com `next/dynamic`, os ids podem mudar na hidratação. Para abrir, importe de `@finance/contracts/panel`; carregue os schemas por `lib/contract-schemas.ts`.
7. **MCP com poucas chamadas.** Prefira ampliar `get_financial_overview` com uma opção a criar uma ferramenta que o agente precise chamar em sequência. Descrições também contam: `tools/list` vai inteiro para o agente.
8. **Sem consulta só para autorizar uma leitura.** Rotas que apenas leem finanças usam `authorizeRead`; a participação é conferida dentro da transação da leitura.
9. **Nada de dados antigos.** Datas na tela têm fuso explícito, e respostas iniciais são descartadas quando os dados mudam.

## Verificação

Requer Docker com o plugin Compose e um navegador Chromium. O `playwright-core` não é dependência do projeto: instale-o fora do repositório e informe onde está.

```bash
export PLAYWRIGHT_MODULE=/caminho/node_modules/playwright-core/package.json
export CHROMIUM_EXECUTABLE=/caminho/do/chrome
pnpm perf:up      # PostgreSQL descartável em 127.0.0.1:55440, com os dados em memória
pnpm perf:check   # build, dados fictícios e comparação com os limites
pnpm perf:down
```

`perf:check` usa um banco próprio, separado do banco de desenvolvimento. Para usar outro PostgreSQL descartável, defina `BENCHMARK_ADMIN_URL` e ative `pg_stat_statements`. **Nunca aponte para um servidor com dados reais:** o script recria o banco `marvin_benchmark` e troca as senhas dos usuários do Marvin.

### O que é verificado

Os dados e o relógio são sempre os mesmos (28/10/2026), então o mesmo código gera as mesmas contagens. Os limites ficam em `scripts/performance-budgets.json`:

| Medida | Onde | Margem sobre a referência |
| --- | --- | --- |
| `calls`: requisições à API | telas e visão geral do MCP | +1 |
| `sql`: consultas ao banco | telas, rotas e ferramentas | +15% |
| `kb`: tamanho da resposta | rotas e ferramentas | +15% |
| `htmlKb`: tamanho da página | telas | +15% |
| `scriptKb`: JavaScript pedido pelo HTML, sem compressão | telas | +10% |

Os limites percentuais são arredondados para cima. Uma medida que desaparece ou aparece sem referência também reprova.

**Tempo não reprova**, porque varia com a máquina. Para medi-lo, compare duas versões na mesma máquina com `seed` e `run --root <checkout>`, descritos no início de `scripts/benchmark-performance.mts`.

### Quando reprovar

1. Procure a causa pelas regras acima. Muitas chamadas indicam tela sem carga inicial; muitas consultas indicam leitura dentro de laço.
2. Se o aumento for necessário, rode o `check` com `--update`, confira o diff de `performance-budgets.json` e explique cada aumento no PR. Não aumente a margem para passar.
3. Se uma melhoria reduzir os valores, atualize a referência também, para o ganho não se perder.

```bash
pnpm --filter @finance/web exec tsx ../../scripts/benchmark-performance.mts check --update
```

### Ao criar uma tela, rota ou ferramenta

Acrescente-a às listas de `scripts/benchmark-performance.mts` (`legacy` ou `combined` para rotas, `analysis` para ferramentas e a lista de telas em `dashboard`) e grave a referência com `--update`. O script não descobre telas novas sozinho. Se ela tiver leitura em lote nova, inclua-a também em `bulk-reads.integration.test.ts`, que confere se o número de consultas se mantém com mais lançamentos.

A verificação é manual: o repositório não tem CI que a execute.
