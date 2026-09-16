# @pacec/djen-collector

Cliente da API pública do CNJ que alimenta o `comunica.pje.jus.br` (Diário de
Justiça Eletrônico Nacional e Plataforma Nacional de Editais): consulta de
comunicações **por advogado (OAB), no Brasil inteiro**.

É independente dos coletores de processo (`@pacec/tjmg-collector`,
`@pacec/eproc-collector`): não usa navegador, não implementa
`JudicialCollector`, não depende de `@pacec/judicial` e não tem dependência de
runtime (só `fetch` nativo). Aqueles respondem "o que há no processo X"; este
responde "o que foi publicado para o advogado Y". Persistência, agendamento e
notificação ficam em `@pacec/judicial-store` e `apps/juridico-worker` — ver
[entrega 005](../../docs/entregas/005-juridico-intimacoes-djen.md).

## Uso

```ts
import { DjenClient, descobrirIdentidades } from '@pacec/djen-collector';

const cliente = new DjenClient();

// No cadastro do advogado (uma vez): lista registros para a equipe confirmar.
const candidatos = await descobrirIdentidades(cliente, {
  numero: '123456',
  uf: 'MG',
});

// Na varredura: todas as identidades confirmadas, Brasil inteiro por padrão.
const resultado = await cliente.consultar({
  oabs: [
    { numero: '123456', uf: 'MG' },
    { numero: '123456', uf: 'MG', sufixo: 'N' },
  ],
  periodo: { inicio: '2026-09-10', fim: '2026-09-16' },
});
```

`consultar` devolve o período inteiro ou lança `DjenError`; nunca uma lista
truncada em silêncio.

## Comportamento da API medido em 16/09/2026

Tudo abaixo foi medido contra a API real. Os testes de `src/client.test.ts`
reproduzem cada caso com dados sintéticos.

| Fato                                                                                                                                      | Consequência no pacote                                                                              |
| ----------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------- |
| Omitir `siglaTribunal` consulta os 118 tribunais numa requisição.                                                                         | Escopo `'nacional'` é o padrão.                                                                     |
| `siglaTribunal=TJMG,TJSP` → HTTP 500 "sistema muito ocupado"; parâmetro repetido → vale só o último, com HTTP 200.                        | Uma requisição por tribunal quando o escopo é restrito.                                             |
| O número da OAB não é único: sem `ufOab`, `123456` trouxe comunicação de outra pessoa inscrita em SP.                                     | `uf` obrigatória.                                                                                   |
| `ufOab=XX` e OAB inexistente → HTTP 200 com `count: 0`.                                                                                   | UF/número inválidos são erro antes de qualquer requisição.                                          |
| `numeroOab` compara string exata: `123456` não encontra `123456N`. 5,2% dos registros de advogado têm sufixo (68% no SEEU, 14% no TJSP).  | Identidade = número + sufixo + UF; consulta uma vez por identidade e une por `id`.                  |
| O sufixo `N` foi a mesma pessoa em 131/131 casos; o `A` foi **outra** pessoa em 3/25 (ex.: o mesmo número do DF com e sem o sufixo A).    | `descobrirIdentidades` só sugere; a equipe confirma. Nenhuma variante vira identidade sozinha.      |
| O mesmo advogado aparece com nomes diferentes entre tribunais (inclusive "ADVOGADO NÃO CADASTRADO NO SISTEMA PROJUDI" com a OAB correta). | Nome nunca é chave.                                                                                 |
| Limite de 20 requisições por janela, informado em `X-RateLimit-Limit`/`X-RateLimit-Remaining`; 429 traz `Retry-After`.                    | `Limitador` lê os headers; 429 tem orçamento próprio de espera.                                     |
| `itensPorPagina=1000` funciona, `5000` → HTTP 500. Paginação de 244 itens em páginas de 50: 244 ids únicos.                               | Páginas de 100; varredura confere o `count` da primeira página.                                     |
| `/api/v1/comunicacao/tribunal` expõe `dataUltimoEnvio` de cada tribunal.                                                                  | `tribunaisDefasados` distingue "sem publicação" de "tribunal parado"; `null` quando não verificado. |

Datas são aceitas pela API em mais de um formato, mas o pacote exige
`yyyy-mm-dd` para evitar ambiguidade dia/mês.

## O que não faz

- **Não calcula prazo.** Disponibilização não é publicação (CPC, art. 224,
  §2º) e a contagem exige calendário de dias úteis por tribunal/comarca.
- **Não trata cancelamento com dado real validado.** Os campos existem no
  modelo e são expostos (`ativa`, `cancelamento`), mas não apareceram em
  nenhuma amostra.
- **Não conhece sufixos fora de `SUFIXOS_OBSERVADOS`.** A lista vem de amostra
  de campo, não de documentação do CNJ.

## Verificação

```powershell
bun run --filter @pacec/djen-collector test      # sintético, sem rede
bun run --filter @pacec/djen-collector smoke -- 123456 MG   # API real, só leitura
```
