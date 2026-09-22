# Entrega 022 — separação do Jurídico, etapa 5: repositório próprio

> Leia antes: [`guardrails.md`](../../guardrails.md),
> [entrega 015](015-juridico-separacao-trava.md),
> [entrega 021](021-juridico-poda-tabelas-contabeis.md).

Status: implementado e verificado gerando o repositório num clone descartável
em 22/09/2026. **Pendente de validação do responsável.** Nada foi criado no
GitHub: publicar é decisão do responsável.

Branch `feat/juridico-repositorio-proprio`, empilhado sobre
`feat/juridico-poda-tabelas-contabeis` (021). Última etapa da separação.

## O que faz

`scripts/juridico-repo/gerar-repositorio.ps1` gera o repositório do Jurídico a
partir deste, **com o histórico**:

```powershell
pwsh -File scripts/juridico-repo/gerar-repositorio.ps1 -Destino ../PACEC-Juridico
```

Passo a passo do script:

1. exige a árvore limpa (o repositório novo sai do histórico, não do disco);
2. clona para o destino e **remove o `origin`** — o repositório novo nasce sem
   caminho de volta para este, para ninguém empurrar por engano;
3. reescreve o histórico com `git filter-branch`, tirando tudo o que não está
   em `scripts/juridico-repo/manifesto.json` (a lista da entrega 015), mais a
   pilha, os exemplos e os scripts do Contábil;
4. ajusta a raiz: o `package.json` perde os scripts do Contábil e do piloto, o
   `docker-compose.yml` fica só com o banco de testes, e `.prettierignore` e
   `.gitignore` perdem as linhas de lá;
5. roda `bun install` e `bun run check` **dentro do repositório gerado** — se
   qualquer coisa falhar, o script para com erro.

O `-PularVerificacao` existe para inspecionar o resultado sem esperar o
`check`; sem ele, a geração é verificada.

## Resultado medido

| Medida                           | Origem  | Repositório gerado                                   |
| -------------------------------- | ------- | ---------------------------------------------------- |
| Commits                          | 128     | **123** (5 tocavam só o Contábil)                    |
| Tamanho do `.git`                | 14,1 MB | **2,8 MB**                                           |
| Apps                             | 7       | 4 (`juridico-api`, `-web`, `-worker`, `ocr`)         |
| Pacotes                          | 19      | 16                                                   |
| Objetos do Contábil no histórico | —       | **0** (`git rev-list --all --objects` não acha nada) |
| `bun run check`                  | —       | 17 tarefas, 196 testes, 0 falhas                     |

O `apps/ocr` vai junto: é o container do PaddleOCR que resolve o captcha do
eproc (manifesto, `infraCompartilhada`).

## Duas coisas que a geração ensinou

- **O container de testes é o mesmo.** O Compose gerado declara o projeto
  `pacec` de propósito: se a máquina já tiver o `pacec-postgres-test`, ele é
  adotado em vez de o Compose tentar criar outro com o mesmo nome e falhar.
- **O build do painel exige `NEXT_PUBLIC_JURIDICO_API_URL`**, que vem do
  `.env.juridico`. Nenhum segredo viaja com o repositório, então a verificação
  define um valor local só para o build. No destino real, crie o
  `.env.juridico` a partir de `examples/juridico/environment.example`.

## O que **não** foi feito

- Nenhum repositório no GitHub, nenhum `origin`, nenhum push: é decisão do
  responsável, e o script não faz isso.
- A documentação do Contábil (`docs/production.md`, `docs/POS_FECHAMENTO.md`,
  `pilot-homologation.md` e outras) **vai junto**: o `guardrails.md` aponta
  para esses arquivos, e removê-los deixaria referências quebradas. Podar a
  documentação é um passo separado, com leitura humana.
- O repositório gerado ainda tem o `guardrails.md` inteiro, que fala dos dois
  produtos. Ele continua válido como história; a limpeza é decisão sua.

## Como publicar (quando você decidir)

1. Gere com o script, para um destino fora deste repositório.
2. Crie o repositório vazio no GitHub.
3. No destino: `git remote add origin <url>` e `git push -u origin <branch>`.
4. Copie o `.env.juridico` por fora (nunca pelo Git) e rode
   `bun run juridico:db:deploy` apontando para o banco do destino.

## Como reverter

O script não altera este repositório: reverter é apagar a pasta gerada.
