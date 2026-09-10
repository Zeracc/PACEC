# Entrega 001 — aplicações jurídicas independentes

Registro de revisão do PR #6, mesclado em main. Código entregue; nenhuma implantação de produção executada por este agente.

## Objetivo e limites

Separar as composições de painel, API e worker por produto, compartilhando autenticação e contratos via pacotes. Bancos, domínios, segredos e instâncias WhatsApp devem ser próprios. O piloto jurídico não incorpora ainda agenda/OCR e demais funcionalidades do contábil; essa equivalência de recursos continua no backlog.

## Critérios de aceite e evidências

| Critério                                               | Evidência                                                                   | Situação                                                                    |
| ------------------------------------------------------ | --------------------------------------------------------------------------- | --------------------------------------------------------------------------- |
| Apps não importam código umas das outras               | Revisão de imports; uso de pacotes @pacec                                   | Revisado                                                                    |
| Dev contábil inicia somente as três apps contábeis     | Filtros explícitos no package.json                                          | Revisado                                                                    |
| API jurídica não registra módulos comerciais contábeis | Composição JudicialAppModule; teste HTTP de rota inexistente na entrega 002 | Testado                                                                     |
| Contato de outro escritório não recebe vínculo         | store.test.ts                                                               | Testado em PGlite                                                           |
| Revogação e mudança de telefone invalidam acesso       | store.test.ts                                                               | Testado em PGlite                                                           |
| Referência inicial não é tratada como novidade         | judicial/index.test.ts e store.test.ts                                      | Testado                                                                     |
| Coleta parcial não substitui referência completa       | Mesmos testes                                                               | Testado                                                                     |
| Lease expirado não pode persistir resultado            | store.test.ts                                                               | Testado em PGlite                                                           |
| Compatibilidade da autenticação compartilhada          | auth.test.ts; lint, tipagem e build dos produtos                            | Testado parcialmente; login real com banco externo ainda requer homologação |
| Coleta real TJMG por número CNJ                        | Protocolo no guia de runtime                                                | Pendente                                                                    |
| Concorrência de processos em PostgreSQL externo        | Exige ambiente próprio                                                      | Pendente                                                                    |

## Correção identificada na revisão posterior

A entrega 002 corrige a lista de manifests copiados pelos Dockerfiles contábeis antes de instalar dependências. A entrega 001 não havia incluído os novos workspaces nessa etapa. A instalação congelada foi verificada na entrega 002; o build integral das imagens depende do CI.

## Instalação e reversão

Ver [guia de inicialização](../juridico-runtime.md). Migração 001 é exclusiva do banco jurídico. Ele recebe também as migrações-base existentes e, portanto, contém tabelas contábeis não utilizadas; não compartilha dados com o banco contábil.

Para reverter operacionalmente, pare as apps jurídicas e retorne à versão anterior do código. Preserve o banco e snapshots para análise; não há necessidade de remover tabelas. A extração de autenticação afetou os imports contábeis, por isso a reversão deve usar um commit completo e validado, nunca apenas remover o pacote auth.

## Validação original

11 testes, 45 assertions; lint, typecheck e build nos 17 pacotes. A entrega 002 amplia essa cobertura e registra seu resultado separadamente. Nenhuma execução automática equivale a homologação real do PJe/WhatsApp.
