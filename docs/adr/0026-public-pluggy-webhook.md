# ADR 0026 · Webhook público da Pluggy

- Data: 2026-12-30
- Status: implementado no checkout. A publicação pelo Cloudflare e a entrega real pela Pluggy ainda não foram validadas.
- Altera: [ADR 0004](0004-mvp-behavior-and-access.md), no acesso somente por LAN ou VPN
- Tutorial: [Webhook da Pluggy](../pluggy-webhook.md)

## Contexto

A Pluggy pode avisar quando um banco é atualizado, mas só entrega em um endereço HTTPS público. O Marvin roda em um homelab e guarda dados financeiros. Até aqui, nada dele respondia pela internet.

A ideia inicial era autenticar o aviso com um par de chaves. O Passport só permite informar a URL e o evento. Ele não oferece chave pública, assinatura nem cabeçalho próprio, que existem apenas no Dashboard comercial da Pluggy. Para esse caso, a documentação sugere um token difícil de adivinhar na URL.

## Decisão

**Uma rota pública.** `POST /api/webhooks/pluggy` é a única rota alcançável pela internet. Ela não devolve conteúdo e não aceita sessão, bearer ou cookie.

**O aviso é só um gatilho.** O Marvin aceita `item/updated` de uma conexão cadastrada e inicia a mesma conferência do botão **Conferir agora**. Valores e movimentações vêm sempre da API da Pluggy. Um aviso não cria, altera ou estorna lançamentos.

**Chave na URL, conferida duas vezes.**

| Camada | Verificação |
| --- | --- |
| Cloudflare, regra de firewall | IP da Pluggy, método, caminho e chave exata |
| Nginx Proxy Manager | Conexão vinda do `cloudflared`, IP informado pelo Cloudflare, caminho exato, `POST`, até 64 KB |
| Nginx Proxy Manager, host privado | Recusa a rota do webhook e as conexões do `cloudflared` |
| Marvin | Chave de 256 bits, comparada em tempo constante, antes de ler o corpo ou o banco |

O Cloudflare Access foi descartado porque exige uma credencial em cabeçalho.

**Falha fechada.** Sem uma chave válida no ambiente, a rota responde 404.

**Resposta rápida e leitura limitada.** A conferência começa depois da resposta, porque a Pluggy espera no máximo dez segundos. Cada pessoa tem a própria fila (ver [ADR 0027](0027-financial-spaces.md)). O primeiro aviso inicia a leitura na hora. Os seguintes são atendidos juntos por outra, cinco minutos depois. Uma leitura incompleta é repetida até três vezes, com o mesmo intervalo.

## Consequências

- O Marvin não consegue provar que o aviso veio da Pluggy nem que não foi alterado. Quem descobrir a chave ainda precisa sair pelo IP da Pluggy e conhecer um Item ID cadastrado. O resultado seria, no máximo, uma leitura a cada cinco minutos.
- A chave aparece na tela do Passport e na regra do Cloudflare. O Nginx não registra essa rota. Entre o Nginx e o Marvin ela segue por HTTP, como o restante do painel, então quem interceptar esse trecho da rede local pode lê-la.
- A leitura diária continua necessária. A Pluggy desiste depois de três tentativas, e um reinício do Marvin logo após a resposta perde o aviso.
- A troca da chave exige atualizar o `.env`, a regra do Cloudflare e o webhook no Passport. Avisos recusados nesse intervalo não voltam sozinhos.
- O IP da Pluggy pode mudar. Nesse caso os avisos são recusados até a atualização das regras.
- O Cloudflare lê o aviso, que contém apenas identificadores. Nenhum valor ou descrição passa por ele.
- Quem controlar a conta do Cloudflare pode criar outras rotas no túnel. O firewall do homelab precisa limitar o `cloudflared` ao Nginx Proxy Manager e impedir a troca de IP dele, e os hosts privados precisam recusar suas conexões. Essas regras entram antes do túnel.
