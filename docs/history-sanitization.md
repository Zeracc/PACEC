# Sanitização do histórico — 13/10/2026

Operação autorizada pelo responsável após a revisão do portfólio.

## O que foi removido

- E-mail pessoal de autoria e de committer: substituído pelo endereço público
  `Zeracc@users.noreply.github.com`, com atribuição ao perfil GitHub.
- Dois identificadores de processo sem origem sintética comprovada, incluindo
  suas variantes sem pontuação. Quando apareciam em fixtures, receberam valores
  fictícios distintos com o formato preservado.
- Referências de ambiente identificadas: instância e endpoint específicos de
  provedor, caminhos locais e identificação de conexão/escritório de teste.
- Política adicional de exclusão para arquivos reais de ambiente, dumps,
  chaves privadas e artefatos locais. Nenhum segredo local foi incorporado.

## Verificação

Foi criada e verificada uma cópia de recuperação antes das alterações.
`git-filter-repo` 2.47.0 reescreveu 153 commits na cópia de preparação, incluindo
37 branches remotas, a revisão do portfólio, o trabalho local preservado e as
referências de 14 PRs obtidas do GitHub. A topologia dos commits e merges foi
preservada; os hashes mudaram.

Todos os 153 commits e 1.636 blobs alcançáveis foram examinados: nenhum valor
da lista de remoção permaneceu e nenhum e-mail pessoal de autoria permaneceu.
A comparação da árvore `main` encontrou apenas as substituições previstas em
duas fixtures e um documento. Não houve alteração de regras de negócio.

Gitleaks 8.30.1 não detectou segredos no histórico reescrito. A validação da
aplicação foi repetida no clone sanitizado com instalação pelo lockfile,
formatação, lint, tipos, 209 testes e build. Dados e credenciais reais de
WhatsApp ou de tribunais não foram utilizados.

A publicação preserva as branches existentes e usa atualização atômica com
`--force-with-lease` por referência, para recusar alterações concorrentes.
O trabalho local não publicado fica preservado no clone de manutenção e não
é enviado como parte dessa operação.

## Como continuar trabalhando

Depois da publicação, use um clone novo do repositório ou a cópia sanitizada.
Não faça merge, pull seguido de push ou force-push de uma cópia anterior: isso
pode recolocar o histórico removido. Trabalho não publicado deve ser transferido
por revisão/cherry-pick, usando a versão sanitizada dos commits.

Arquivos de ambiente e bancos existentes permanecem locais. A configuração
para um clone novo está no [README](../README.md).

## Limite das referências de PRs e caches

O GitHub não permite sobrescrever suas referências `refs/pull/*`. PRs antigos,
caches, forks e clones anteriores podem conservar os commits originais mesmo
depois da atualização de todas as branches. O suporte do GitHub precisa avaliar
a remoção de caches e referências internas; esse resultado não é controlado
por um push Git.

[Procedimento oficial de remoção de dados sensíveis](https://docs.github.com/en/authentication/keeping-your-account-and-data-secure/removing-sensitive-data-from-a-repository).

### Dados para uma solicitação ao suporte

- Repositório: `Zeracc/PACEC`.
- Referências de PRs afetadas: 14.
- Primeiros commits alterados informados pela ferramenta:
  `cf2172e455d6fcdac7f13f6a86b6471d03aefae2` e
  `e4846d46316cd7e1f3d5b7f97e2d981b946aa4da`.
- LFS não está em uso.
- Nenhuma solicitação foi enviada automaticamente; a avaliação do suporte
  depende da natureza dos dados e das políticas do GitHub.

Backups de recuperação contêm o histórico original e devem permanecer privados,
fora do versionamento e da distribuição do portfólio.
