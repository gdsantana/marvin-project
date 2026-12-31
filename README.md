<p align="center">
  <img src="docs/images/marvin-project-banner.png" alt="Marvin Project — controle financeiro pessoal" width="100%">
</p>

# Marvin Project

Aplicação pessoal de controle financeiro em reais brasileiros, com interface web em pt-BR e integração com Hermes por MCP. O projeto roda em um monorepo pnpm e foi pensado para self-hosting.

[Explorar a demonstração](https://marvin-project.gdsantana.dev/demo/) · [Rodar a demo localmente](apps/landing/README.md)

A demo usa dados fictícios e permite testar o painel e cinco ações do Hermes sem cadastro. Cada aba começa com uma cópia independente. Recarregar a página, usar **Restaurar** ou completar 30 minutos reinicia os dados. O endereço público depende da publicação do site com a demo.

## Funcionalidades

- Contas, cartões, receitas, despesas e transferências.
- Caixa em corretoras, aportes, devoluções e distribuição da carteira na abertura.
- Compras parceladas, faturas, previsões e relatórios.
- API HTTP autenticada e servidor MCP separado.
- Persistência PostgreSQL com regras financeiras centralizadas.
- Espaços financeiros pessoais e compartilhados, com permissões de administração, edição ou somente leitura.

## Instalação no homelab

Após a primeira release pública, instale a versão estável mais recente em uma VM Linux com Docker Compose:

```bash
curl -fsSL https://github.com/gdsantana/marvin-project/releases/latest/download/install.sh | bash
```

Execute em um terminal interativo. A instalação usa `~/marvin`, que deve estar vazio ou ainda não existir, sem precisar salvar o script ou preparar um diretório intermediário. Para escolher uma versão e outro diretório, consulte o [guia de instalação](docs/deployment.md#primeira-instalação-sem-clone).

O mesmo `scripts/install.sh` da revisão é publicado nas releases. Ele repete entradas inválidas de HTTPS, usuário e senha. Se a porta 3000 ou 3001 estiver ocupada, pede outra porta para a Web e usa a seguinte para o MCP, por exemplo 4000 e 4001.

O instalador cria as configurações e credenciais, baixa as imagens do GitHub Container Registry (GHCR), prepara o PostgreSQL e inicia Web e MCP. Ele pede a origem HTTPS e a criação da conta da interface; ao final, exibe o token bearer para conectar o agente ao MCP. Configure também um proxy privado, DNS e HTTPS. Enquanto a release ou as imagens forem privadas, é necessária autenticação conforme o [guia de instalação](docs/deployment.md#primeira-instalação-sem-clone).

Para atualizar uma instalação existente para a última release estável pública, execute no diretório de instalação, sem precisar de `gh` ou login no GitHub. O atualizador requer `curl` e `jq`:

```bash
./update-homelab.sh
# Ou selecione uma versão: ./update-homelab.sh vX.Y.Z
# Ou pule a confirmação: ./update-homelab.sh -y
```

O atualizador baixa Web e MCP da mesma versão, faz backup, aplica migrations e reinicia os dois serviços. O PostgreSQL tem ciclo de atualização separado. Revise as notas e bloqueie o acesso pelo proxy e Hermes antes da confirmação; siga o [guia de operação](docs/deployment.md#atualização-de-instalação-existente) para backups, recuperação e verificação. Com `-y`, o script segue direto após baixar as imagens e verificar o banco, sem perguntar.

Releases usam Release Please: mudanças convencionais integradas à `main` acumulam-se em um PR de release. Quando esse PR é integrado, o workflow gera a tag, publica imagens Web/MCP no GHCR e anexa os arquivos de instalação. O deploy no homelab é manual. A release estará pronta para instalar quando contiver `marvin-deploy.tar.gz`.

## Desenvolvimento local

Requisitos: Node.js, pnpm 12 e Docker para iniciar o PostgreSQL local.

```bash
pnpm install
```

Para configurar o banco, aplicar migrations e criar a conta proprietária, siga o [guia de desenvolvimento local](docs/deployment.md#postgresql-para-desenvolvimento-local). Depois, inicie a interface com `pnpm dev:web`; para iniciar o servidor MCP em outro terminal, use `pnpm dev:mcp`.

`pnpm db:seed` substitui os dados financeiros locais por dados fictícios e preserva o login e as sessões. O Cartão Nubank fica com R$ 800,00 de dívida inicial disponível para vincular em **Faturas**. A fatura aberta do Cartão Itaú inclui R$ 300,00 registrados como **Ajuste de fatura**. A **Carteira XP** começa com R$ 420,00 em caixa e R$ 22.550,00 aplicados em renda fixa, ações e fundos imobiliários, dos quais R$ 9.000,00 formam a reserva de emergência, e recebe um aporte de R$ 1.500,00 por mês.

Em **Investimentos**, clique em **Patrimônio líquido** para consultar a composição e os demais saldos. O seletor de conta filtra o total investido, a distribuição por classe e as abas. O patrimônio líquido, a conta corrente com poupança e a reserva de emergência continuam consolidados. Alterne a finalidade no título do gráfico para ver a distribuição de cada carteira.

Em **Investimentos → Outras operações**, cadastre uma conta vinculada à corretora, informe o caixa inicial e, opcionalmente, o valor já aplicado por classe na data de abertura. Use **Transferir entre contas** para movimentar caixa entre banco e corretora. Em **Movimentações**, os aportes correspondem às compras registradas, com custos. Transferir dinheiro de volta ao banco não gera rendimento. Em **Investimentos → Histórico**, registre os valores do extrato por corretora e data para comparar a distribuição com a posição anterior. O [guia do MCP](docs/mcp.md#lembrete-mensal-de-investimentos-no-hermes) inclui um lembrete mensal opcional no Hermes. `pnpm --silent db:seed --investments-json` exporta uma carteira de exemplo em centavos de BRL, sem conectar ao banco.

Em **Posições**, expanda uma classe para ver os lotes atuais e o saldo sem detalhamento. Selecione a conta e cadastre o ativo com classe, tipo e emissor. Selecione **Registrar compra** para uma aplicação nova ou **Detalhar saldo anterior** para identificar parte do extrato sem movimentar caixa. A primeira operação fixa a data de corte da conta. Complete as classes antes de confirmar. Se o caixa contábil incluir aportes já aplicados, confira a diferença com o extrato em **Detalhar saldo anterior**. Confirme o débito somente se toda a diferença corresponder a aplicações anteriores da conta. A partir daí, atualize os valores nos lotes. Novos extratos agregados servem para conferência. Veja o [exemplo de renda fixa](specs/investimentos/design.md).

A separação técnica do banco está no [ADR 0012](docs/adr/0012-database-runtime-and-migration-roles.md): a Web usa `marvin_app`; migrations e manutenção usam `marvin_migrator`; o provisionamento de roles usa a conexão administrativa. Isso não cria usuários da interface: outras contas e o compartilhamento seguem o [guia de espaços financeiros](docs/deployment.md#espaços-financeiros-e-outras-contas). Para bases existentes, siga o procedimento explícito `--adopt-existing` no [guia de deploy](docs/deployment.md#separação-de-privilégios-postgresql); não altere ownership de uma base real sem backup e revisão.

## Documentação

- [Deploy e operação no homelab](docs/deployment.md)
- [Releases e atualização do homelab](docs/deployment.md#releases-e-deploy-com-imagens-publicadas)
- [Migrations do banco](docs/migrations.md)
- [Arquitetura e limites entre os pacotes](ARCHITECTURE.md)
- [Modelo de dados e invariantes financeiros](docs/data-model.md)
- [API HTTP](docs/api.md)
- [Ferramentas MCP](docs/mcp.md)
- [Padrão de desempenho](docs/performance.md)
- [Verificações e validação](docs/verification.md)
- [Decisões arquiteturais](docs/adr/)

### Reserva de emergência

Em **Investimentos → Outras operações → Cadastrar conta**, informe o caixa separado dos valores aplicados. Escolha carteira de longo prazo, reserva de emergência ou distribuição personalizada. Na divisão personalizada, o total da classe já inclui a parcela reservada.

Para um valor existente, abra **Configurar reserva → Composição da reserva**, selecione a conta, o destino e a classe. Informe parte do saldo ou escolha **Usar total**. A operação mantém o total aplicado e o caixa. Se outra sessão alterar a posição, clique em **Recarregar posição**, confira a data e o saldo e informe o valor novamente. Em contas com lotes, selecione a conta e use **Posições → classe do ativo → Reclassificar**. Se houver principal líquido informado, confira a divisão em **Corrigir posição**.

Em **Configurar reserva → Configurar meta**, escolha um valor em reais ou meses de cobertura e marque as categorias essenciais. A média usa os seis meses fechados anteriores, inclusive os meses sem despesas. A reserva funciona sem meta. O patrimônio conhecido e a distribuição usam os valores informados. O painel identifica posições parciais.

## Licença

O código original está disponível sob a [licença MIT](LICENSE). Dependências e componentes de terceiros mantêm suas próprias licenças.
