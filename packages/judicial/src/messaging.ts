import type { compareSnapshots, JudicialSnapshot } from './index.js';

export type JudicialInteractiveOption = {
  id: string;
  title: string;
  description?: string;
};

export type JudicialInteractive = {
  footer?: string;
  options: readonly JudicialInteractiveOption[];
  // Meta renders at most three reply buttons; longer catalogues need a list.
  presentation?: 'button' | 'list';
  listButton?: string;
};

export type JudicialSchedulableService = {
  id: string;
  name: string;
  description?: string | null;
  meetingDurationMinutes: number;
};

export type JudicialOfferedSlot = {
  serviceId: string;
  startsAt: Date;
  durationMinutes: number;
};

// Meta limits: reply button titles 20 characters, list row titles 24,
// row descriptions 72, footers 60, and at most 10 rows per list. The
// catalogue validates names against these same limits.
export const JUDICIAL_SERVICE_NAME_LIMIT = 24;
export const JUDICIAL_SERVICE_DESCRIPTION_LIMIT = 72;
export const JUDICIAL_MENU_OPTION_LIMIT = 10;

const optOutFooter = 'Envie SAIR para não receber mensagens.';
const uuid =
  '[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}';

export const JUDICIAL_MENU: JudicialInteractive = {
  footer: optOutFooter,
  options: [
    { id: 'judicial:query', title: 'Consultar processo' },
    { id: 'judicial:team', title: 'Falar com a equipe' },
  ],
  presentation: 'button',
};

// "Agendar consultoria" only appears when the office has an active service
// in the catalogue — an empty menu option would lead the client nowhere.
export function judicialMenu(input: {
  scheduling: boolean;
}): JudicialInteractive {
  if (!input.scheduling) return JUDICIAL_MENU;
  return {
    footer: optOutFooter,
    options: [
      { id: 'judicial:query', title: 'Consultar processo' },
      { id: 'judicial:schedule', title: 'Agendar consultoria' },
      { id: 'judicial:team', title: 'Falar com a equipe' },
    ],
    presentation: 'button',
  };
}

/**
 * Título da opção dentro do limite da Meta. O catálogo já recusa nomes
 * longos, mas serviços cadastrados antes disso continuam existindo: corta na
 * palavra inteira e marca com reticências, em vez de partir a palavra ao
 * meio ("Revisão de benefício pre").
 */
export function shortenServiceTitle(name: string) {
  const clean = name.trim();
  if (clean.length <= JUDICIAL_SERVICE_NAME_LIMIT) return clean;
  const cut = clean.slice(0, JUDICIAL_SERVICE_NAME_LIMIT - 1);
  const lastSpace = cut.lastIndexOf(' ');
  const base = lastSpace >= 12 ? cut.slice(0, lastSpace) : cut;
  return `${base.replace(/[\s,.;:-]+$/, '')}…`;
}

export function judicialServiceMenu(
  services: readonly JudicialSchedulableService[],
): JudicialInteractive {
  return {
    footer: optOutFooter,
    options: services.slice(0, JUDICIAL_MENU_OPTION_LIMIT).map((service) => ({
      id: `judicial:service:${service.id}`,
      title: shortenServiceTitle(service.name),
      ...(service.description
        ? {
            description: service.description.slice(
              0,
              JUDICIAL_SERVICE_DESCRIPTION_LIMIT,
            ),
          }
        : {}),
    })),
    presentation: 'list',
    listButton: 'Ver serviços',
  };
}

export function judicialSlotMenu(
  slots: readonly JudicialOfferedSlot[],
  timezone: string,
): JudicialInteractive {
  return {
    footer: optOutFooter,
    options: slots.slice(0, JUDICIAL_MENU_OPTION_LIMIT).map((slot) => ({
      // The chosen time travels inside the option id, so a reply identifies
      // the service and the exact start without server-side session state.
      id: `judicial:slot:${slot.serviceId}:${Math.floor(slot.startsAt.getTime() / 1000)}`,
      title: formatJudicialSlot(slot.startsAt, timezone),
      description: `${slot.durationMinutes} min`,
    })),
    presentation: 'list',
    listButton: 'Ver horários',
  };
}

export function judicialRescheduleMenu(
  appointmentId: string,
  slots: readonly JudicialOfferedSlot[],
  timezone: string,
): JudicialInteractive {
  return {
    footer: optOutFooter,
    options: slots.slice(0, JUDICIAL_MENU_OPTION_LIMIT).map((slot) => ({
      id: `judicial:reslot:${appointmentId}:${Math.floor(slot.startsAt.getTime() / 1000)}`,
      title: formatJudicialSlot(slot.startsAt, timezone),
      description: `${slot.durationMinutes} min`,
    })),
    presentation: 'list',
    listButton: 'Ver horários',
  };
}

export function formatJudicialReschedulePrompt(
  startsAt: Date,
  timezone: string,
) {
  return `Sua reunião está marcada para ${formatJudicialSlot(startsAt, timezone)}. Escolha o novo horário:`;
}

export function formatJudicialCancellation(startsAt: Date, timezone: string) {
  return `Sua reunião de ${formatJudicialSlot(startsAt, timezone)} foi cancelada. Se quiser marcar outro horário, responda AGENDAR.`;
}

export const JUDICIAL_SEM_REUNIAO =
  'Você não tem reunião marcada. Para marcar uma, responda AGENDAR.';

export function formatJudicialMenu(officeName: string) {
  return `Olá! Você está falando com ${officeName}.\n\nComo podemos ajudar?`;
}

export function formatJudicialServicePrompt() {
  return 'Sobre qual atendimento você quer conversar? Escolha uma opção para ver os horários disponíveis.';
}

export function formatJudicialSlotPrompt(serviceName: string) {
  return `Estes são os próximos horários disponíveis para ${serviceName}. Escolha o que preferir.`;
}

export function formatJudicialAppointmentConfirmation(input: {
  serviceName: string;
  startsAt: Date;
  timezone: string;
  meetingDetails?: string | null;
  // Remarcar precisa dizer que remarcou: repetir "Agendamento confirmado"
  // faz o cliente achar que criou uma segunda reunião (achado 9).
  remarcado?: boolean;
}) {
  const details = input.meetingDetails?.trim();
  return [
    input.remarcado
      ? `Reunião remarcada: ${input.serviceName}.`
      : `Agendamento confirmado: ${input.serviceName}.`,
    `${input.remarcado ? 'Novo horário' : 'Data e horário'}: ${formatJudicialSlot(input.startsAt, input.timezone)}.`,
    details ? `Acesso/local: ${details}.` : null,
    'Para mudar de horário responda REMARCAR; para desmarcar, CANCELAR.',
  ]
    .filter((line): line is string => Boolean(line))
    .join('\n');
}

export function formatJudicialSlot(startsAt: Date, timezone: string) {
  const date = new Intl.DateTimeFormat('pt-BR', {
    timeZone: timezone,
    weekday: 'short',
    day: '2-digit',
    month: '2-digit',
  }).format(startsAt);
  const time = new Intl.DateTimeFormat('pt-BR', {
    timeZone: timezone,
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).format(startsAt);
  return `${date} ${time}`;
}

function parseJudicialSelection(id: string) {
  if (id === 'judicial:query')
    return { kind: 'query', number: undefined } as const;
  if (id === 'judicial:team') return { kind: 'team' } as const;
  if (id === 'judicial:schedule') return { kind: 'schedule' } as const;
  if (id === 'judicial:update') return { kind: 'update' } as const;
  const service = new RegExp(`^judicial:service:(${uuid})$`).exec(id);
  if (service) return { kind: 'service', serviceId: service[1]! } as const;
  const slot = new RegExp(`^judicial:slot:(${uuid}):(\\d{10,})$`).exec(id);
  if (slot)
    return {
      kind: 'slot',
      serviceId: slot[1]!,
      startsAt: new Date(Number(slot[2]) * 1_000),
    } as const;
  // Remarcação carrega a reunião, não o serviço: o horário escolhido move a
  // reunião que já existe em vez de criar outra.
  const reslot = new RegExp(`^judicial:reslot:(${uuid}):(\\d{10,})$`).exec(id);
  if (reslot)
    return {
      kind: 'reslot',
      appointmentId: reslot[1]!,
      startsAt: new Date(Number(reslot[2]) * 1_000),
    } as const;
  return null;
}

// `offered` carries the option ids of the last menu sent to this sender, so
// a typed number resolves against what the client actually saw. Providers
// that render menus as buttons send the id instead.
export function parseJudicialCommand(
  text: string,
  selectionId?: string,
  offered?: readonly string[],
) {
  const value = text.trim().toUpperCase();
  if (/^(SAIR|PARAR|CANCELAR MENSAGENS)$/.test(value))
    return { kind: 'stop' } as const;
  if (selectionId) {
    const selected = parseJudicialSelection(selectionId);
    if (selected) return selected;
  }
  const typedNumber = /^\d{1,2}$/.test(value) ? Number(value) : null;
  if (typedNumber && offered?.length) {
    const option = offered[typedNumber - 1];
    const selected = option ? parseJudicialSelection(option) : null;
    if (selected) return selected;
  }
  if (typedNumber === 1 || value === 'CONSULTAR PROCESSO')
    return { kind: 'query', number: undefined } as const;
  if (typedNumber === 2 || value === 'FALAR COM A EQUIPE')
    return { kind: 'team' } as const;
  if (/^AGENDAR( CONSULTORIA)?$/.test(value))
    return { kind: 'schedule' } as const;
  // Vêm depois do opt-out de propósito: "CANCELAR MENSAGENS" é parar de
  // receber, "CANCELAR" sozinho é desmarcar a reunião. A ordem das regras é
  // o que separa as duas.
  if (/^REMARCAR$/.test(value)) return { kind: 'reschedule' } as const;
  if (/^CANCELAR( REUNI[AÃ]O)?$/.test(value))
    return { kind: 'cancel' } as const;
  // Resposta ao aviso de atualização de processo aprovado pelo escritório.
  if (/^VER( ATUALIZA[CÇ][AÃ]O)?$/.test(value))
    return { kind: 'update' } as const;
  const match =
    /^(?:CONSULTAR|CONSULTA)(?:\s+(\d{7}-\d{2}\.\d{4}\.\d\.\d{2}\.\d{4}))?$/.exec(
      value,
    );
  return match
    ? ({ kind: 'query', number: match[1] || undefined } as const)
    : ({ kind: 'help' } as const);
}

// Factual excerpt only. Document bodies never become instructions or legal advice.
export function formatJudicialSummary(
  snapshot: JudicialSnapshot,
  comparison: ReturnType<typeof compareSnapshots>,
) {
  if (!snapshot.complete) throw new Error('JUDICIAL_SNAPSHOT_INCOMPLETE');
  const clean = (s: string) => s.replace(/\p{Cc}/gu, ' ').slice(0, 350);
  const lines = [
    `Consulta pública TJMG — ${snapshot.processNumber}`,
    `Consultado em: ${snapshot.collectedAt}`,
    comparison.baseline
      ? 'Primeira consulta registrada. O histórico anterior não é novidade.'
      : comparison.changed
        ? 'Foram identificadas mudanças desde a consulta anterior.'
        : 'Sem novidades desde a consulta anterior.',
  ];
  const movements = comparison.baseline
    ? snapshot.movements.slice(0, 3)
    : comparison.addedMovements.slice(0, 3);
  for (const movement of movements)
    lines.push(`${clean(movement.occurredAt)}: ${clean(movement.description)}`);
  if (comparison.addedMovements.length > 3)
    lines.push(
      `Mais ${comparison.addedMovements.length - 3} movimentações novas no histórico.`,
    );
  lines.push(
    `Documentos disponíveis: ${snapshot.documents.length}. Novos: ${comparison.addedDocuments.length}; conteúdo alterado: ${comparison.changedDocuments.length}.`,
  );
  if (comparison.absentMovements.length || comparison.absentDocumentIds.length)
    lines.push(
      'Há registros anteriores ausentes na consulta atual. Isso precisa ser conferido pelo escritório.',
    );
  lines.push(
    'Este é um resumo dos registros públicos. Para interpretação da decisão e próximos passos, fale com o escritório.',
  );
  return lines.join('\n');
}
