import {
  CLIENT_DOCUMENT_TYPES,
  normalizeClientDocument,
} from '@pacec/judicial';
import { z } from 'zod';

// Cliente sem WhatsApp (entrega 010): nome e CPF ou RG, e a ciência
// explícita de quem cadastra de que sem número nada é enviado ao cliente —
// o vínculo serve só para consultar o tribunal e repassar depois.
export const clientWithoutPhoneSchema = z
  .object({
    name: z.string().trim().min(2).max(120),
    documentType: z.enum(CLIENT_DOCUMENT_TYPES),
    document: z.string().trim().min(1).max(30),
  })
  .strict()
  .transform((client, context) => {
    const document = normalizeClientDocument(
      client.documentType,
      client.document,
    );
    if (!document) {
      context.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['document'],
        message: `${client.documentType} inválido.`,
      });
      return z.NEVER;
    }
    return { ...client, document };
  });

export const withoutWhatsAppFields = {
  client: clientWithoutPhoneSchema,
  identityVerified: z.literal(true),
  withoutWhatsAppAcknowledged: z.literal(true),
};

export const clientWithoutPhoneApiSchema = {
  type: 'object',
  description:
    'Cliente sem WhatsApp: vínculo por CPF ou RG, só para consulta. Exige withoutWhatsAppAcknowledged=true.',
  required: ['name', 'documentType', 'document'],
  properties: {
    name: { type: 'string' },
    documentType: { type: 'string', enum: [...CLIENT_DOCUMENT_TYPES] },
    document: { type: 'string' },
  },
};

/** Mensagem que o painel mostra quando o CPF/RG não confere. */
export function invalidClientDocumentMessage(error: z.ZodError) {
  const issue = error.issues.find((item) => item.path.includes('document'));
  return issue?.message.endsWith('inválido.')
    ? `${issue.message} Confira o número digitado.`
    : null;
}
