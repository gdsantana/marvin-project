# Webhook da Pluggy

Com o webhook, a Pluggy avisa o Marvin quando um banco é atualizado e a conferência começa na hora. Ele é opcional: sem ele, a leitura diária e o botão **Conferir agora** continuam funcionando.

O aviso vale para todas as pessoas que usam a instalação: o Marvin confere os bancos de quem cadastrou a conexão avisada. Cada pessoa cria o webhook no próprio Passport, com a mesma URL (passo 6).

A decisão e as camadas de segurança estão no [ADR 0026](adr/0026-public-pluggy-webhook.md). A configuração do Nginx Proxy Manager abaixo foi testada na versão 2.17.1, por HTTP e com o `cloudflared` simulado. Os passos no Cloudflare e na Pluggy seguem a documentação de 30/12/2026 e ainda não foram executados.

## Caminho do aviso

```text
Pluggy (52.67.145.81)
  → Cloudflare: confere IP, rota e chave
  → cloudflared (192.168.1.30)
  → Nginx Proxy Manager (192.168.1.10): só a rota do webhook
  → Marvin (192.168.1.20:3000): confere a chave de novo
```

O `cloudflared` abre a conexão de dentro para fora. **Não abra portas no roteador.**

O Passport só permite informar a URL e o evento, sem cabeçalho nem assinatura. Por isso, a chave vai na própria URL. **Trate a URL completa como uma senha.**

Troque os valores de exemplo pelos seus:

| Exemplo | Significado |
| --- | --- |
| `hooks.example.com` | Endereço público, usado só pelo webhook |
| `marvin.example.com`, `mcp.example.com` | Endereços privados, que continuam na LAN/VPN |
| `192.168.1.30` | LXC ou VM só para o `cloudflared` |
| `192.168.1.10` | Nginx Proxy Manager |
| `192.168.1.20` | VM do Marvin |

## Antes de começar

1. O domínio precisa estar na sua conta do Cloudflare. Ative a verificação em duas etapas nessa conta.
2. Confira o IP de envio em [Responding to notifications](https://docs.pluggy.ai/en/docs/developer-tools/webhooks-ref#responding-to-notifications). Em 30/12/2026 era `52.67.145.81`. A página trata dos webhooks do Dashboard, e a documentação não diz se o Passport usa o mesmo IP. A seção **Conferir** mostra como confirmar.

Siga a ordem. As proteções entram antes de o endereço existir.

## 1. Marvin

1. Em um terminal privado, gere a chave com `openssl rand -hex 32` e guarde-a no seu gerenciador de senhas.
2. No `.env` da VM do Marvin, preencha `PLUGGY_WEBHOOK_TOKEN` com esse valor.
3. Na própria VM do Marvin, recrie a Web e teste, sem a chave:

```bash
docker compose --env-file .env --env-file .env.ops -f infra/compose.yml up -d --build --force-recreate web
curl -s -o /dev/null -w '%{http_code}\n' -X POST http://192.168.1.20:3000/api/webhooks/pluggy
```

O resultado certo é `401`. Se aparecer `404`, a chave está vazia ou não tem os 64 caracteres, ou a imagem ainda não tem essa rota. Se você instalou pela release, atualize primeiro para uma versão que inclua o webhook e recrie a Web com o arquivo Compose da sua instalação, sem `--build`.

## 2. Firewall do Cloudflare

No domínio, abra **Security → Security rules → Create rule → Custom rules**. Dê o nome `Webhook Pluggy`, escolha **Edit expression**, cole a regra com a sua chave no lugar de `CHAVE` e selecione **Block**:

```text
(http.host eq "hooks.example.com" and (
  ip.src ne 52.67.145.81
  or http.request.method ne "POST"
  or http.request.uri.path ne "/api/webhooks/pluggy"
  or http.request.uri.query ne "token=CHAVE"
))
```

A regra bloqueia tudo nesse endereço que não seja um `POST` do IP da Pluggy, na rota do webhook e com a chave exata. O bloqueio acontece no Cloudflare, antes de chegar à sua casa. A chave é necessária porque o IP da Pluggy é o mesmo para todos os clientes dela. O plano gratuito permite cinco regras desse tipo.

O **Bot Fight Mode** vale para o domínio inteiro, não aceita exceções e pode barrar a Pluggy. Se ele estiver ligado e os avisos falharem, desligue-o ou use outro domínio para o webhook.

## 3. Nginx Proxy Manager

Crie um **Proxy Host** para o webhook:

- **Domain Names:** `hooks.example.com`
- **Scheme, Host e Port:** `http`, `192.168.1.20`, `3000`
- **Cache Assets** e **Websockets Support:** desligados
- **SSL:** certificado válido para `hooks.example.com`, emitido por DNS Challenge. Um certificado curinga (`*.example.com`) evita publicar o nome do endereço nos registros públicos de certificados. Ligue **Force SSL**.
- **Custom locations:** vazio

Em **Advanced**, cole:

```nginx
location = /api/webhooks/pluggy {
  if ($realip_remote_addr != "192.168.1.30") { return 403; }
  if ($http_cf_connecting_ip != "52.67.145.81") { return 403; }
  if ($request_method != POST) { return 405; }

  access_log off;
  error_log /dev/null crit;

  client_max_body_size 64k;
  client_body_timeout 10s;
  proxy_connect_timeout 5s;
  proxy_read_timeout 15s;

  proxy_set_header Host $host;
  proxy_set_header Cookie "";
  proxy_set_header Authorization "";
  proxy_pass http://192.168.1.20:3000/api/webhooks/pluggy;
}

location / { return 404; }
```

Mantenha estes detalhes:

- **`location /` com 404** impede que o painel e a API do Marvin apareçam nesse endereço.
- **`access_log off` e `error_log`** evitam que a chave, que está na URL, fique gravada nos registros.
- **O caminho completo em `proxy_pass`** fixa o destino. Sem ele, um caminho disfarçado poderia chegar a outra rota.
- **`$realip_remote_addr`** é o IP real da conexão. Se o Nginx Proxy Manager rodar em container e não enxergar o IP do `cloudflared`, tudo responde `403`: corrija a rede do container em vez de remover a verificação. O Nginx Proxy Manager confia no cabeçalho `X-Real-IP` vindo da rede local, então uma **Access List** por IP poderia ser enganada.

Nos Proxy Hosts privados (`marvin.example.com`, `mcp.example.com` e os demais do homelab), adicione em **Advanced**:

```nginx
if ($realip_remote_addr = "192.168.1.30") { return 403; }
```

Assim, o túnel não alcança os outros serviços, nem com uma rota criada por engano no Cloudflare.

Só em `marvin.example.com`, adicione também a linha abaixo. Ela impede que alguém da rede local use o webhook pelo endereço privado, sem passar pelo Cloudflare:

```nginx
location = /api/webhooks/pluggy { access_log off; return 404; }
```

## 4. Máquina do túnel e firewall do homelab

Faça este passo inteiro **antes** de instalar o `cloudflared`. Uma rota criada por engano, ou por alguém com acesso à sua conta do Cloudflare, só alcança o que este firewall permitir.

1. Crie um LXC só para o `cloudflared`, com IP fixo (`192.168.1.30`). Se a sua rede permitir, coloque-o em uma VLAN própria.
2. O firewall do Proxmox vem desligado. Ligue-o no **Datacenter**, no nó e no LXC, e marque **Firewall** na placa de rede do LXC. **Atenção:** ao ligar no Datacenter, o Proxmox passa a bloquear entradas por padrão. Antes, confirme que a sua máquina de administração continuará com acesso.
3. Em **Firewall → Options** do LXC, ligue **IP filter** e **MAC filter**. Sem isso, quem invadir essa máquina pode trocar o próprio IP e escapar dos bloqueios do Nginx.
4. Crie as regras do LXC nesta ordem:

| Direção | Origem ou destino | Porta | Ação |
| --- | --- | --- | --- |
| Entrada | Máquina de administração | 22/TCP | Permitir |
| Entrada | Qualquer | Todas | Bloquear |
| Saída | `192.168.1.10` | 443/TCP | Permitir |
| Saída | Seu servidor DNS | 53/TCP e UDP | Permitir |
| Saída | `10.0.0.0/8`, `172.16.0.0/12`, `192.168.0.0/16`, `100.64.0.0/10`, `169.254.0.0/16` | Todas | Bloquear |
| Saída | Internet | 7844/TCP e UDP, 443/TCP | Permitir |
| Saída | Qualquer | Todas | Bloquear |

A permissão para o Nginx e o DNS vem antes do bloqueio da rede local. A faixa `100.64.0.0/10` é usada por VPNs como o Tailscale. Se a sua VPN usa outra faixa, inclua-a no bloqueio, e não instale a VPN nesse LXC. **Desligue o IPv6 nesse LXC.** Com ele ligado, seus equipamentos podem ter endereços públicos do provedor, que as regras acima não bloqueiam. As [portas do túnel](https://developers.cloudflare.com/cloudflare-one/networks/connectors/cloudflare-tunnel/configure-tunnels/tunnel-with-firewall/) estão na documentação do Cloudflare.

5. Na VM do Marvin, a porta 3000 deve aceitar somente o Nginx Proxy Manager (`192.168.1.10`). Use o firewall do Proxmox: o Docker pode publicar portas sem passar pelo firewall da própria VM.
6. No roteador, confirme que não há encaminhamento de portas nem UPnP para essas máquinas.
7. Teste **dentro do LXC**, antes de continuar. A primeira chamada deve expirar ou ser recusada. A segunda deve responder `403`: repita com **cada** endereço privado que existe no Nginx Proxy Manager.

```bash
curl -m 5 http://192.168.1.20:3000/api/health
curl -m 5 -s -o /dev/null -w '%{http_code}\n' --resolve marvin.example.com:443:192.168.1.10 https://marvin.example.com/login
cat /proc/sys/net/ipv6/conf/all/disable_ipv6
```

O último comando deve mostrar `1`, que indica IPv6 desligado.

8. Confirme que o Nginx enxerga o IP certo. No container do Nginx Proxy Manager, a última linha dos registros em `/data/logs/proxy-host-*_access.log` deve trazer `[Client 192.168.1.30]`. Se aparecer o IP do roteador ou do container, os bloqueios por IP não valem: corrija a rede (NAT entre VLANs ou modo de rede do container) antes de seguir.

## 5. Cloudflare Tunnel

1. No Cloudflare, em **Networking → Tunnels**, crie o túnel e instale o serviço no LXC com o comando mostrado. O token do túnel é um segredo.
2. Na aba **Routes**, adicione uma aplicação publicada:
   - **Hostname:** `hooks.example.com`, sem caminho
   - **Service:** `https://192.168.1.10:443`
   - **TLS → Origin Server Name:** `hooks.example.com`
   - **Disable TLS certificate verification:** desligado
3. Não crie rota de rede privada (CIDR), endereço curinga ou outra aplicação nesse túnel.
4. No DNS público, `hooks.example.com` deve aparecer com proxy do Cloudflare. `marvin.example.com` e `mcp.example.com` não devem existir no DNS público.

## 6. Webhook no Passport

No [Passport](https://passport.pluggy.ai), em **Acesso via API → Webhooks**, crie:

- **URL:** `https://hooks.example.com/api/webhooks/pluggy?token=CHAVE`
- **Evento:** `item/updated`, em vez de **Todos os eventos**

O Marvin responde aos demais eventos, mas não faz nada com eles.

Se outra pessoa também conectou bancos, ela repete este passo no Passport dela. A URL contém a chave da instalação, então envie-a por um canal privado.

## Conferir

**De fora da rede**, por outra internet, todos precisam responder `403`. Qualquer outro código significa que a regra do Cloudflare não está ativa. Não use a chave neste teste:

```bash
for path in / /login /api/health /api/v1/accounts /api/webhooks/pluggy; do
  curl -s -o /dev/null -w "%{http_code} $path\n" "https://hooks.example.com$path"
done
curl -s -o /dev/null -w '%{http_code} POST\n' -X POST https://hooks.example.com/api/webhooks/pluggy
```

**Aviso real:** depois que um banco atualizar no Passport, a hora da última conferência deve mudar em **Configurações → Pluggy**.

| Sintoma | Causa provável |
| --- | --- |
| O Cloudflare mostra um bloqueio com IP diferente do esperado, na hora em que o banco atualizou | O Passport pode usar outro IP, ou alguém descobriu a chave. Confirme o IP com o suporte da Pluggy antes de liberá-lo |
| Bloqueio com o IP certo | Chave, rota ou método diferente da regra, ou Bot Fight Mode |
| Nenhum bloqueio e nenhuma conferência | IP do `cloudflared` diferente no Nginx, `PLUGGY_WEBHOOK_TOKEN` diferente da URL, conciliação pausada ou Item ID não cadastrado |
| A conferência demora alguns minutos | Normal: há no mínimo cinco minutos entre duas leituras da mesma pessoa feitas por aviso |

Em **Security → Events**, no Cloudflare, você vê o que foi bloqueado e o IP de origem.

## Manutenção

- **Uma vez por ano, ou após mexer na rede:** repita os testes do passo 4 e da seção **Conferir**.
- **Trocar a chave:** gere outra, atualize o `.env`, recrie a Web e atualize a regra do Cloudflare. Depois crie no Passport o webhook com a URL nova e apague o antigo, em cada conta que o usa. Use **Conferir agora**, porque avisos recusados não voltam.
- **IP da Pluggy mudou:** atualize a regra do Cloudflare e o Nginx.
- **Suspeita de vazamento:** esvazie `PLUGGY_WEBHOOK_TOKEN` e recrie a Web, ou desligue a rota do túnel. A leitura diária continua. Depois troque a chave.
- **Não compartilhe** capturas da tela de webhooks do Passport nem da regra do Cloudflare: as duas mostram a chave.
- **Atualizações:** mantenha `cloudflared`, Nginx Proxy Manager e Marvin atualizados.
