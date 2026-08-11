# Retenção de documentos no Cloudflare R2

Este procedimento se aplica aos arquivos recebidos pelo WhatsApp e armazenados
no bucket privado R2. O PostgreSQL guarda somente metadados, OCR, revisão e
auditoria; os bytes do documento ficam no R2.

## Decisão de negócio antes da configuração

Defina e aprove com o controlador dos dados e a assessoria jurídica:

| Classe de dado                 | Prazo              | Evento inicial                           | Responsável       |
| ------------------------------ | ------------------ | ---------------------------------------- | ----------------- |
| Documento recebido e rejeitado | `<prazo aprovado>` | data da rejeição                         | operação/jurídico |
| Documento validado             | `<prazo aprovado>` | conclusão do processo ou obrigação legal | operação/jurídico |
| Documento não associado        | `<prazo aprovado>` | data do recebimento                      | operação          |
| Backup criptografado           | `<prazo aprovado>` | data do backup                           | segurança         |

Não use um prazo arbitrário como decisão jurídica. A regra deve contemplar
LGPD, obrigações fiscais/contábeis aplicáveis, contratos e direito de defesa.
O bucket de documentos não deve ser usado para backup; mantenha bucket e
credenciais separados.

## Configuração do bucket de documentos

1. Crie um bucket exclusivo, por exemplo `pacec-documents-prod`.
2. Não habilite acesso público, domínio público ou URL pública.
3. Crie uma credencial S3 da aplicação com escopo somente de leitura e escrita
   nesse bucket. Configure `STORAGE_PROVIDER=r2`, `R2_ENDPOINT`,
   `R2_ACCESS_KEY_ID`, `R2_SECRET_ACCESS_KEY` e `R2_BUCKET` somente nos
   containers `api` e `worker`.
4. Mantenha `MALWARE_SCAN_PROVIDER=clamav` em produção. O arquivo só deve ser
   apresentado pelo endpoint autenticado do PACEC, nunca por URL permanente do
   R2.
5. Para administrar regras de lifecycle, use um token Cloudflare separado com
   a permissão `Workers R2 Storage Write`. Não entregue esse token à aplicação.

## Regra de expiração no Dashboard

No painel Cloudflare, siga **R2 Object Storage → bucket de documentos →
Settings → Object Lifecycle Rules → Add rule**. Crie uma regra de expiração
com o prazo aprovado. Se o bucket for dedicado exclusivamente a documentos,
não informe prefixo; assim todos os objetos do bucket ficam sujeitos à mesma
retenção.

Para políticas diferentes por classe, o R2 filtra lifecycle por prefixo. Neste
caso, não basta mudar a regra do Cloudflare: a aplicação deve gravar cada
classe em uma chave distinta, como `received/`, `rejected/` e `validated/`.
Como o PACEC hoje usa chaves segregadas por organização, mas não por status de
revisão, a política por status exige uma evolução adicional de armazenamento.

Uma regra de lifecycle exclui o objeto automaticamente após o prazo. A remoção
normalmente ocorre em até 24 horas, mas não é instantânea. Depois da exclusão,
o PACEC deve marcar o metadado como expirado para não oferecer uma prévia que
já não existe no R2. Essa reconciliação deve rodar no worker e produzir evento
de auditoria sem registrar conteúdo do documento.

## Bucket Lock: somente para retenção mínima obrigatória

Use **Bucket Lock** apenas quando houver uma obrigação de manter arquivos por
um prazo mínimo. A regra de lock prevalece sobre lifecycle: se lifecycle
tentar excluir em 30 dias e o lock exigir 90, o objeto só poderá sair após 90
dias. Não use lock indefinido sem aprovação formal, pois ele impede atender
exclusões antecipadas legítimas.

## Validação antes de dados reais

1. Envie um documento fictício e confirme que ele aparece na revisão autenticada.
2. Confira no R2 que o objeto está no bucket privado correto.
3. Verifique o cabeçalho `x-amz-expiration` do objeto novo ou a regra exibida no
   Dashboard.
4. Em um bucket de homologação, use prazo curto e confirme a remoção após a
   janela operacional do R2.
5. Confirme que a URL do PACEC passa a responder “mídia indisponível” após a
   expiração e que o banco preserva somente a auditoria necessária.

Referência oficial: [Object lifecycles da Cloudflare R2](https://developers.cloudflare.com/r2/buckets/object-lifecycles/)
e [Bucket locks da Cloudflare R2](https://developers.cloudflare.com/r2/buckets/bucket-locks/).
