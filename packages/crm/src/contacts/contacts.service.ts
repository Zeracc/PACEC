import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import type { AuthenticatedUser } from '@pacec/juridico-auth';
import { withTransaction } from '@pacec/juridico-database';

/**
 * Opt-in registrado pela equipe, para o caso em que o consentimento veio por
 * fora do WhatsApp (contrato assinado, e-mail, atendimento presencial).
 *
 * O caminho normal é automático: quem escreve para o escritório registra um
 * opt-in de `SERVICE` no recebimento (`@pacec/judicial-store`, entrega 020).
 * Esta rota existe para o que ficou de fora — inclusive contatos anteriores a
 * essa regra — e segue `docs/uazapi.md`: fonte, evidência e categorias são
 * obrigatórias, e o registro **não abre a janela de atendimento**. Sem uma
 * mensagem do cliente nas últimas 24 horas o envio continua recusado.
 */
@Injectable()
export class ContactsService {
  private static readonly CATEGORIAS = [
    'AUTHENTICATION',
    'SERVICE',
    'UTILITY',
    'MARKETING',
  ] as const;

  async registerOptIn(
    user: AuthenticatedUser,
    contactId: string,
    input: {
      source?: string;
      evidence?: string;
      categories?: string[];
      occurredAt?: string;
    },
  ) {
    const source = input.source?.trim();
    const evidence = input.evidence?.trim();
    const categories = [
      ...new Set(input.categories?.map((item) => item.trim().toUpperCase())),
    ].filter((item): item is (typeof ContactsService.CATEGORIAS)[number] =>
      ContactsService.CATEGORIAS.includes(
        item as (typeof ContactsService.CATEGORIAS)[number],
      ),
    );
    if (!source || source.length > 100)
      throw new BadRequestException('A origem do consentimento é obrigatória.');
    if (!evidence || evidence.length > 2_000) {
      throw new BadRequestException(
        'A evidência do consentimento é obrigatória.',
      );
    }
    if (!categories.length || categories.length !== input.categories?.length)
      throw new BadRequestException('Categorias de consentimento inválidas.');

    return withTransaction(async (repositories) => {
      const scope = { organizationId: user.organizationId };
      const contact = await repositories.contacts.findByIdWithData(
        scope,
        contactId,
      );
      if (!contact) throw new NotFoundException('Contato não encontrado.');
      const occurredAt = input.occurredAt
        ? new Date(input.occurredAt)
        : new Date();
      if (Number.isNaN(occurredAt.getTime()) || occurredAt > new Date())
        throw new BadRequestException('Data do consentimento inválida.');
      const { consent } = await repositories.contacts.recordWhatsAppConsent(
        scope,
        {
          contactId,
          action: 'GRANTED',
          source,
          evidence,
          categories,
          occurredAt,
          recordedByUserId: user.id,
        },
      );
      // Quem registrou, com que origem e quando: a revisão depois é por aqui.
      await repositories.auditLogs.record(scope, {
        userId: user.id,
        entityType: 'Contact',
        entityId: contactId,
        action: 'WHATSAPP_OPT_IN_RECORDED',
        before: { optedOutAt: contact.optedOutAt },
        after: { consentId: consent.id, source, categories, occurredAt },
      });
      return {
        id: consent.id,
        registradoEm: consent.occurredAt,
        categorias: categories,
      };
    });
  }
}
