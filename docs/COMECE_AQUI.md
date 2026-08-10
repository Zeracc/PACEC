# Comece aqui: operação do piloto local

Este é o guia canônico para iniciar e testar o PACEC com o banco persistente do
piloto e a Uazapi real. Para a operação diária, comece somente por este arquivo.

## Endereço do painel

**Painel do piloto:** <http://localhost:8080>

A porta `3000` é interna do container `web` e não é publicada no Windows. O
Nginx publica a aplicação completa na porta `8080` e encaminha:

- `/` para o painel web;
- `/api/*` para a API;
- `/api/webhooks/whatsapp/uazapi/*` para o receptor do webhook.

Ao iniciar o piloto, estes serviços sobem em conjunto:

```text
postgres → api + worker → web → proxy (porta 8080)
```

## Depois de ligar o computador

Na raiz do projeto, execute:

```powershell
powershell.exe -NoProfile -ExecutionPolicy Bypass -File .\scripts\start-pilot.ps1
```

O script inicia toda a stack, espera a API ficar pronta, mostra os containers e
imprime a URL do painel. O resultado esperado termina com:

```text
PACEC pilot is ready.
Panel:     http://localhost:8080
Readiness: http://localhost:8080/api/ready
```

Não é necessário executar `build`, migrations ou rotação de credenciais após
um simples reboot.

## Qual comando usar

| Situação                                | Comando                                |
| --------------------------------------- | -------------------------------------- |
| Ligou ou reiniciou o computador         | `.\scripts\start-pilot.ps1`            |
| Alterou credenciais ou instância Uazapi | `.\scripts\rotate-pilot-uazapi.ps1`    |
| Alterou código ou recebeu migrations    | sequência de atualização abaixo        |
| Quer apenas verificar                   | `docker compose ... ps` e `/api/ready` |

### Atualização após mudança de código

Use sempre o projeto e o overlay do piloto:

```powershell
docker compose --env-file .env -p pacec-pilot -f docker-compose.yml -f docker-compose.pilot.yml --profile full build

docker compose --env-file .env -p pacec-pilot -f docker-compose.yml -f docker-compose.pilot.yml --profile full up -d postgres

powershell.exe -NoProfile -ExecutionPolicy Bypass -File .\scripts\backup-pilot-postgres.ps1

docker compose --env-file .env -p pacec-pilot -f docker-compose.yml -f docker-compose.pilot.yml --profile full run --rm api bun run db:deploy

docker compose --env-file .env -p pacec-pilot -f docker-compose.yml -f docker-compose.pilot.yml --profile full up -d
```

### Alteração de credenciais Uazapi

Depois de atualizar as variáveis correspondentes no `.env`, execute:

```powershell
powershell.exe -NoProfile -ExecutionPolicy Bypass -File .\scripts\rotate-pilot-uazapi.ps1
```

O script sincroniza a credencial criptografada no banco, aplica migrations,
recria API/worker, verifica `ready: true` e confirma o worker em `uazapi`.
Se o ID da instância ou o segredo do webhook mudar, atualize também a URL na
Uazapi.

## Verificação rápida

```powershell
docker compose --env-file .env -p pacec-pilot -f docker-compose.yml -f docker-compose.pilot.yml --profile full ps

Invoke-RestMethod http://localhost:8080/api/ready
```

Todos os serviços devem aparecer como `Up` e `healthy`. A API deve responder:

```json
{
  "status": "ready"
}
```

Se o Docker Desktop mostrar uma imagem como **In use**, isso significa somente
que há um container associado. Confirme `STATUS` com o comando acima; imagens
em uso podem estar vinculadas a containers parados.

## Teste funcional

1. Abra <http://localhost:8080> e entre no painel.
2. Confirme que a instância está conectada e o circuito está `CLOSED`.
3. Envie uma nova mensagem pelo WhatsApp do participante de teste.
4. Acompanhe a conversa, a qualificação e a oferta de horários no painel.
5. Escolha um horário no celular e confirme a etapa **Reunião agendada**.

O roteiro funcional detalhado está em
[AGENDAMENTO_E_HANDOFF_HUMANO.md](AGENDAMENTO_E_HANDOFF_HUMANO.md).

## Regras que evitam ambientes duplicados

- Não use `docker compose` sem `-p pacec-pilot` e sem o overlay
  `docker-compose.pilot.yml` para testar a Uazapi real.
- Não execute `bun run db:seed` no piloto.
- Não execute `docker compose down --volumes`.
- Não use <http://localhost:3000> para a stack Docker do piloto.

Referências técnicas, necessárias apenas para manutenção:

- [pilot-environment.md](pilot-environment.md): provisionamento, segurança e
  detalhes do ambiente;
- [uazapi.md](uazapi.md): contrato e controles da integração;
- [docker-execution-guide.md](docker-execution-guide.md): arquitetura Docker,
  staging e recuperação.
