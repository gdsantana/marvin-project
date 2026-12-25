# Landing page do Marvin

A landing e a demo são arquivos estáticos, sem cookies ou analytics. Para abrir o site completo, execute na raiz do repositório com as dependências do monorepo instaladas.

```bash
pnpm build:demo
python3 -m http.server 8058 --bind 127.0.0.1 --directory apps/web/demo/.next/site
```

Abra [a landing](http://127.0.0.1:8058/) ou [a demonstração](http://127.0.0.1:8058/demo/). Use localhost ou HTTPS para que o navegador disponibilize `crypto.randomUUID()`. Veja as [instruções de publicação](../../docs/deployment.md#site-público-e-demonstração).

## Animações

O gráfico do Hero parte do SVG em `index.html`. [hero.js](hero.js) lê os pontos desse SVG e os redesenha em um canvas, com a câmera acompanhando o saldo fictício dia a dia. Para mudar a curva, edite os polígonos `.balance` e `.backdrop`: cada coluna de 56 unidades é um dia, cada unidade vertical vale R$ 20 e a forma se repete a cada 26 dias. O primeiro ponto, em `x = -56`, só completa a borda esquerda do SVG.

O gráfico para enquanto o cursor lê um valor e quando sai da tela. Sem JavaScript ou com movimento reduzido, a página mostra o SVG estático e dispensa as demais animações. As seções aparecem com a rolagem somente em navegadores com `animation-timeline`; nos demais, ficam visíveis desde o início.

## Demonstrações

A galeria usa capturas WebP de `apps/web` em `assets/screens/`. As telas de dezembro de 2026 usam o mesmo cenário fictício da conversa simulada no Discord. A landing não chama a API financeira, o Discord ou o Hermes. O botão **Explorar demo** abre a versão interativa em `/demo/`. O painel e o chat usam dados em memória com datas relativas ao mês atual. Nunca insira informações reais.

O diagrama alterna exemplos de mensageiros e agentes. As combinações dependem da configuração do agente. Os ícones ficam em [assets/flow](assets/flow/LICENSE.txt).

Para atualizar as imagens, use uma instância isolada da Web sem o ambiente ou o banco pessoal. Siga o padrão de interceptação de [validate-visual.ts](../../scripts/validate-visual.ts) para responder a todas as rotas de API com dados fictícios. Capture a interface sem o indicador de desenvolvimento em 1360 × 760 (escala 1,5) e 390 × 844 (escala 2, sufixo `-mobile`). Confira as legendas e os valores do chat ao substituir as imagens.

O comando de instalação segue o [guia de deploy](../../docs/deployment.md#primeira-instalação-sem-clone). Confira as ferramentas anunciadas na [documentação MCP](../../docs/mcp.md).

Para verificar a galeria, a ampliação, a conversa e a rotação do diagrama, rode na raiz com Playwright externo e Chromium instalado. O primeiro teste abre o HTML local. O segundo requer o servidor estático acima e confere a interação entre o painel e o chat, o reinício e a ausência de chamadas externas ou à API.

```bash
export PLAYWRIGHT_MODULE=/caminho/node_modules/playwright/package.json CHROMIUM_EXECUTABLE=/usr/bin/chromium
node scripts/validate-landing.mjs
node scripts/validate-demo.mjs
```
