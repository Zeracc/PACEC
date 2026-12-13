# Revisão do portfólio jurídico

Data: 13/10/2026. Branch: `docs/portfolio-onboarding`, a partir da `main`.

## Escopo final

- README focado no PACEC Jurídico; o outro produto recebe apenas uma menção
  de desenvolvimento em andamento. Duas capturas existentes do ambiente demo
  apresentam login e painel, armazenadas no próprio repositório. Foram
  inspecionadas; a tela de login está vazia e o painel mostra os dados da demo,
  sem tokens, senhas, telefones ou números de processo.
- Configuração, banco vazio, migrations, primeiro administrador, login,
  usuários da equipe e integrações descritos diretamente no README.
- Segredos da aplicação no `.env.juridico`; contas e contatos no banco;
  credenciais WhatsApp por escritório, cadastradas no painel, com criptografia
  do token e hash do segredo Uazapi. Nenhum banco do mantenedor é exportado.
- Referências internas de teste, caminhos locais, instância específica de
  provedor e números de processo sem origem sintética comprovada substituídos
  por placeholders nos arquivos atuais. Identificadores de fixtures explicitamente
  sintéticas foram preservados.
- Git e Docker também ignoram chaves, certificados privados, arquivos HAR
  e bancos SQLite. Os exemplos de ambiente continuam públicos, sem valores reais.
- Adicionadas configuração Gitleaks e verificação de segurança no CI, com
  bloqueio de arquivos privados encontrados no histórico Git.

A correção anterior do `.env.example` foi mantida: quatro campos opcionais
vazios impediam API/worker de iniciar. Testes de regressão validam o exemplo
versionado e fazem parte do `check`. O exportador jurídico retira essa etapa,
pois as apps e o exemplo correspondente não fazem parte do produto exportado.
Nenhuma regra de negócio, integração externa ou separação de bancos foi alterada.

## Primeiro acesso validado contra PostgreSQL real

Foi usado um banco descartável próprio, em porta alternativa, sem `.env` na
raiz. Somente `.env.juridico` configurou o runtime jurídico:

1. Aplicadas duas migrations Prisma e as migrations do schema `judicial`.
2. Criado o escritório e seu administrador pelo `juridico:bootstrap`.
3. Confirmado no PostgreSQL: um usuário, zero contatos, zero leads, zero
   processos e zero conexões WhatsApp após o bootstrap.
4. Removida a senha de bootstrap do arquivo de ambiente; o login continuou
   funcionando (`201`). Sessão e painel responderam normalmente.
5. Criado um usuário `VIEWER` pela mesma API usada pela tela Equipe; o hash
   da senha não foi devolvido. O novo usuário também autenticou (`201`).
6. Cadastrada uma conexão Uazapi sintética, inativa, apontando para domínio
   `.example`. A listagem não devolveu token nem segredo. Confirmados no banco
   token criptografado e segredo em hash, diferentes dos valores de entrada.
7. Inicializados API/painel offline e a pilha completa `bun run dev:juridico`.
   Na pilha completa o worker estava ativo, sem processos/OABs para consultar,
   com WhatsApp desativado. Prontidão autenticada e login web responderam `200`.
8. Encerrados os processos criados pela validação, removido o banco descartável
   e confirmada sua ausência. Nenhum provedor foi acionado.

Os dados e configurações originais do mantenedor não foram lidos do banco,
copiados ou apagados. A alteração local preexistente na worktree original
permaneceu preservada.

## Verificações de qualidade

| Verificação                   | Resultado                                                                                       |
| ----------------------------- | ----------------------------------------------------------------------------------------------- |
| Instalação limpa com lockfile | Aprovada; clientes Prisma gerados                                                               |
| `bun run format:check`        | Aprovado                                                                                        |
| `bun run check`               | Aprovado: lint, tipos, testes e build dos dois painéis                                          |
| Configuração de exemplo       | 3 testes, 0 falhas                                                                              |
| Pacotes/worker jurídicos      | 167 testes, 0 falhas                                                                            |
| API jurídica                  | 24 testes, 0 falhas                                                                             |
| CRM em PostgreSQL real        | 15 testes, 0 falhas                                                                             |
| Separação/exportação jurídica | 4 testes, 0 falhas; parser PowerShell sem erro                                                  |
| Imagens                       | Capturas existentes de login/painel inspecionadas; PNGs e links relativos do README verificados |

O `check` executou **209 testes, zero falhas**. As quatro verificações de
separação já pertencem aos 167 testes jurídicos, não são somadas novamente.
Parte das tarefas Turborepo aproveitou cache. Uma tentativa de build foi
interrompida durante a limpeza de processos; outra ficou sem concluir na etapa
de compilação. Os arquivos gerados do Next foram movidos dentro da worktree de
validação, sem alterar código, e o build subsequente concluiu em 8,7 segundos.

## Auditoria de segredos

- Gitleaks **8.30.1**, obtido do repositório oficial, aplicado ao snapshot dos
  arquivos públicos atuais e aos **127 commits** acessíveis pelas referências
  locais, com relatórios redigidos e armazenados fora do versionamento.
- A configuração padrão inicialmente apontou oito ocorrências no histórico:
  frases sintéticas de JWT em testes, placeholders de documentação e um
  identificador de instância em exemplo histórico. Nenhuma era um token de
  acesso real. Os arquivos atuais tinham sete ocorrências sintéticas após a limpeza.
- `.gitleaks.toml` mantém todas as regras padrão. As exceções combinam caminho
  específico e valor exato de fixture ou formato explícito de placeholder;
  não há exclusão de arquivos de teste inteiros ou de commits.
- Resultado com as exceções revisadas: **zero segredos detectados** no snapshot
  atual e no histórico. Uma prova sintética confirmou que uma chave nova em
  teste e uma frase de fixture usada fora do teste continuam sendo detectadas.
- A verificação de arquivos privados do CI foi executada localmente: nenhum
  `.env` real, dump, chave privada ou artefato local encontrado no histórico.
- Confirmado que `.env`, `.env.juridico`, `.runtime`, `.secrets` e dumps são
  ignorados. A imagem/arquivo de instalação Linux do scanner do CI está fixado
  em versão e SHA-256, conferido com os checksums publicados pelo projeto.

Esses resultados são evidência de uma auditoria por regras, não uma garantia
absoluta de ausência de qualquer tipo de dado privado. Gitleaks detecta segredos,
não anonimiza nomes, e-mails ou identificadores jurídicos.

## Sanitização histórica autorizada

O responsável autorizou em 13/10/2026 a remoção do e-mail pessoal de autoria e
das referências antigas de ambiente e processos também dos commits anteriores.
A operação preserva a sequência de desenvolvimento e os merges, com mudança de
hashes. Identificadores sintéticos de teste são preservados.

A reescrita é preparada em cópia isolada, depois de backup verificável, e a
publicação usa proteção contra alterações concorrentes nas branches remotas.
O trabalho local não publicado não é incluído automaticamente no envio.

Clones anteriores e backups locais mantêm o histórico original. Após a operação,
use uma cópia sanitizada; não faça merge de branches antigas no histórico novo.
Referências de PRs e caches do GitHub podem conservar commits originais e exigem
tratamento pelo suporte, conforme a
[documentação oficial](https://docs.github.com/en/authentication/keeping-your-account-and-data-secure/removing-sensitive-data-from-a-repository).
Nenhuma solicitação ao suporte é enviada automaticamente.

## Limites e entrega

Não foram homologados envio real de WhatsApp, tribunais, OCR real ou implantação.
A verificação de usuários e configuração foi pela API real; automação de
navegador não estava disponível. O workflow não foi executado no GitHub nesta
sessão: foram validados o scanner, a configuração, o checksum e a verificação
de arquivos privados localmente. Um teste por Docker foi impedido por timeout
do registry; o CI utiliza o binário oficial com checksum, sem depender dessa imagem.

Documentos considerados: `guardrails.md`, `CONTRIBUTING.md`, problemas
recorrentes, arquitetura, runbook, runtime jurídico e entregas de WhatsApp e
separação. Código de bootstrap, usuários e configuração WhatsApp revisado,
assim como seu histórico Git.

A entrega reúne o README, as capturas, a configuração local e a sanitização
autorizada. Os resultados finais da reescrita são registrados separadamente.

Veja o [resultado da sanitização e os cuidados com clones antigos](history-sanitization.md).
