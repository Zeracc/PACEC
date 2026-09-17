import { expect, test } from 'bun:test';
import { z } from 'zod';

import {
  invalidClientDocumentMessage,
  withoutWhatsAppFields,
} from './judicial-client.js';

const schema = z.object(withoutWhatsAppFields).strict();
const body = {
  client: { name: ' Maria ', documentType: 'CPF', document: '529.982.247-25' },
  identityVerified: true,
  withoutWhatsAppAcknowledged: true,
};

test('cliente sem WhatsApp: documento normalizado e ciência obrigatória', () => {
  expect(schema.parse(body).client).toEqual({
    name: 'Maria',
    documentType: 'CPF',
    document: '52998224725',
  });
  // Sem marcar a ciência de que nada é enviado, o cadastro é recusado.
  expect(
    schema.safeParse({ ...body, withoutWhatsAppAcknowledged: false }).success,
  ).toBe(false);
  expect(
    schema.safeParse({ ...body, identityVerified: undefined }).success,
  ).toBe(false);
  // Telefone não entra por este caminho.
  expect(
    schema.safeParse({ ...body, client: { ...body.client, phone: '+5531' } })
      .success,
  ).toBe(false);
});

test('CPF inválido responde mensagem própria; outros erros seguem genéricos', () => {
  const invalid = schema.safeParse({
    ...body,
    client: { ...body.client, document: '529.982.247-24' },
  });
  expect(invalid.success).toBe(false);
  if (!invalid.success)
    expect(invalidClientDocumentMessage(invalid.error)).toBe(
      'CPF inválido. Confira o número digitado.',
    );
  const other = schema.safeParse({ ...body, client: { name: 'M' } });
  if (!other.success)
    expect(invalidClientDocumentMessage(other.error)).toBeNull();
});
