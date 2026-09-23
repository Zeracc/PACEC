import type {
  compareSnapshots,
  JudicialMovement,
  JudicialSnapshot,
} from './index.js';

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

/**
 * Tocar num botão ou numa linha de lista não é digitar: é o ritmo normal de
 * quem percorre o menu, e seis toques em menos de um minuto são comuns numa
 * marcação. O limite por minuto conta só o que foi digitado (achado 10 da
 * homologação), e é esta função que separa os dois casos.
 */
export function isJudicialMenuSelection(
  text: string,
  selectionId?: string,
  offered?: readonly string[],
) {
  if (selectionId && parseJudicialSelection(selectionId)) return true;
  const value = text.trim().toUpperCase();
  const typedNumber = /^\d{1,2}$/.test(value) ? Number(value) : null;
  if (!typedNumber || !offered?.length) return false;
  const option = offered[typedNumber - 1];
  return Boolean(option && parseJudicialSelection(option));
}

// Agradecimento e confirmação encerram o assunto; não são pedido de menu.
// Responder a "obrigado" com a lista de serviços faz o atendimento parecer
// mal configurado (lista de melhorias do responsável, 23/09/2026). Só
// palavras que não pedem nada entram aqui: "SIM" fica de fora de propósito,
// porque pode ser resposta a uma pergunta feita por uma pessoa do escritório.
const acknowledgement =
  /^(OK|OKAY|OKEY|BLZ|BELEZA|VALEU|MUITO OBRIGAD[OA]|OBRIGAD[OA]|BRIGAD[OA]|AGRADECO|GRAT[OA]|CERTO|COMBINADO|FECHADO|ENTENDI|TA|TA BOM|TA CERTO|TA OTIMO|OTIMO|PERFEITO|LEGAL|SHOW|MARAVILHA|DE NADA|ATE LA)$/u;

// Acento, pontuação e emoji saem antes da comparação: "Obrigada!", "obrigado
// 🙏" e "👍" são a mesma coisa para quem lê do outro lado.
function acknowledgementText(value: string) {
  return value
    .normalize('NFD')
    .replace(/\p{Diacritic}/gu, '')
    .replace(/[^\p{Letter}\s]/gu, ' ')
    .replace(/\s+/gu, ' ')
    .trim();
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
  // Depois dos comandos: "OK" e "obrigado" não pedem nada, e uma mensagem só
  // de emoji ("👍") também não. Vem antes do CONSULTAR porque o que resta cai
  // no menu, que é justamente o que não deve acontecer. Número solto fica de
  // fora: é escolha de opção que não existe mais, e aí o menu é a resposta
  // certa.
  const semPalavraNemNumero = !/[\p{Letter}\p{Number}]/u.test(value);
  if (
    value &&
    (semPalavraNemNumero || acknowledgement.test(acknowledgementText(value)))
  )
    return { kind: 'ack' } as const;
  const match =
    /^(?:CONSULTAR|CONSULTA)(?:\s+(\d{7}-\d{2}\.\d{4}\.\d\.\d{2}\.\d{4}))?$/.exec(
      value,
    );
  return match
    ? ({ kind: 'query', number: match[1] || undefined } as const)
    : ({ kind: 'help' } as const);
}

const clean = (value: string) =>
  value
    .replace(/\p{Cc}/gu, ' ')
    .replace(/\s+/gu, ' ')
    .trim();

/**
 * Instante da movimentação, quando dá para saber. O TJMG grava
 * "10/09/2026 14:32:05"; outros formatos caem no `Date.parse`, e o que não
 * for data nenhuma devolve `null` — o texto então não promete ordem.
 */
function movementTime(raw: string) {
  const value = clean(raw);
  const brazilian =
    /^(\d{2})\/(\d{2})\/(\d{4})(?:\s+(\d{2}):(\d{2})(?::(\d{2}))?)?/.exec(
      value,
    );
  if (brazilian)
    return Date.UTC(
      Number(brazilian[3]),
      Number(brazilian[2]) - 1,
      Number(brazilian[1]),
      Number(brazilian[4] ?? 0),
      Number(brazilian[5] ?? 0),
      Number(brazilian[6] ?? 0),
    );
  const parsed = Date.parse(value);
  return Number.isNaN(parsed) ? null : parsed;
}

function movementDate(raw: string) {
  const at = movementTime(raw);
  if (at === null) return clean(raw).slice(0, 40);
  const date = new Date(at);
  return `${String(date.getUTCDate()).padStart(2, '0')}/${String(date.getUTCMonth() + 1).padStart(2, '0')}/${date.getUTCFullYear()}`;
}

/**
 * O tribunal devolve o histórico na ordem da página, que nem sempre é a
 * cronológica. Só reordenamos quando toda data foi entendida: assim o texto
 * pode dizer "mais recente" sem correr o risco de apontar a errada.
 */
function newestFirst(movements: readonly JudicialMovement[]) {
  const dated = movements.map((movement) => ({
    movement,
    at: movementTime(movement.occurredAt),
  }));
  if (dated.some((item) => item.at === null))
    return { movements: [...movements], ordered: false };
  return {
    movements: dated.sort((a, b) => b.at! - a.at!).map((item) => item.movement),
    ordered: true,
  };
}

function plural(count: number, singular: string, many: string) {
  return count === 1 ? singular : many.replace('{n}', String(count));
}

/**
 * Texto que o cliente recebe no WhatsApp depois de uma consulta.
 *
 * Factual excerpt only. Document bodies never become instructions or legal
 * advice: a descrição de cada movimentação sai como o tribunal escreveu, sem
 * reescrita nem interpretação. O que mudou (lista de melhorias do
 * responsável, 23/09/2026) é a moldura em volta dela — dizer o que foi feito,
 * o que mudou desde a última vez e para onde o cliente vai com a dúvida —,
 * porque antes o texto era uma ficha técnica que nem todo cliente lê.
 */
export function formatJudicialSummary(
  snapshot: JudicialSnapshot,
  comparison: ReturnType<typeof compareSnapshots>,
  timezone = 'America/Sao_Paulo',
) {
  if (!snapshot.complete) throw new Error('JUDICIAL_SNAPSHOT_INCOMPLETE');
  const collectedAt = new Date(snapshot.collectedAt);
  const consultedAt = Number.isNaN(collectedAt.getTime())
    ? null
    : new Intl.DateTimeFormat('pt-BR', {
        timeZone: timezone,
        day: '2-digit',
        month: '2-digit',
        year: 'numeric',
        hour: '2-digit',
        minute: '2-digit',
        hourCycle: 'h23',
      }).format(collectedAt);
  const historico = newestFirst(snapshot.movements);
  const novas = newestFirst(comparison.addedMovements);
  const lines = [
    `Consultei o seu processo ${snapshot.processNumber} no sistema do TJMG${consultedAt ? `, agora (${consultedAt})` : ''}.`,
    '',
  ];
  let destaque: readonly JudicialMovement[] = [];
  if (comparison.baseline) {
    lines.push(
      'Esta é a primeira consulta que faço deste processo, então nada aqui é novidade de hoje: é a situação em que ele está. De agora em diante eu aviso você quando algo mudar.',
    );
    destaque = historico.movements.slice(0, 3);
  } else if (comparison.addedMovements.length) {
    lines.push(
      plural(
        comparison.addedMovements.length,
        'Houve uma movimentação nova desde a última consulta:',
        'Houve {n} movimentações novas desde a última consulta. As mais recentes:',
      ),
    );
    destaque = novas.movements.slice(0, 3);
  } else if (comparison.changed) {
    lines.push(
      'O processo mudou desde a última consulta, mas não há movimentação nova no histórico.',
    );
    destaque = historico.movements.slice(0, 1);
  } else {
    lines.push(
      'Nada mudou desde a última consulta: o processo continua como estava.',
    );
    destaque = historico.movements.slice(0, 1);
  }
  if (destaque.length) {
    lines.push('');
    for (const movement of destaque)
      lines.push(
        `${movementDate(movement.occurredAt)} — ${clean(movement.description).slice(0, 350)}`,
      );
  } else if (comparison.baseline)
    lines.push('Ainda não há movimentação registrada no histórico público.');
  const restantes = comparison.addedMovements.length - destaque.length;
  if (!comparison.baseline && restantes > 0)
    lines.push(
      '',
      plural(
        restantes,
        'Há ainda uma movimentação nova além dessa. O escritório tem o histórico completo.',
        'Há ainda {n} movimentações novas além dessas. O escritório tem o histórico completo.',
      ),
    );
  const documentos: string[] = [];
  if (comparison.baseline && snapshot.documents.length)
    documentos.push(
      plural(
        snapshot.documents.length,
        'O processo tem 1 documento público anexado.',
        'O processo tem {n} documentos públicos anexados.',
      ),
    );
  if (comparison.addedDocuments.length)
    documentos.push(
      plural(
        comparison.addedDocuments.length,
        'Entrou 1 documento novo.',
        'Entraram {n} documentos novos.',
      ),
    );
  if (comparison.changedDocuments.length)
    documentos.push(
      plural(
        comparison.changedDocuments.length,
        '1 documento que já existia teve o conteúdo alterado.',
        '{n} documentos que já existiam tiveram o conteúdo alterado.',
      ),
    );
  if (documentos.length) lines.push('', documentos.join(' '));
  if (comparison.absentMovements.length || comparison.absentDocumentIds.length)
    lines.push(
      '',
      'Atenção: registros que apareciam antes não apareceram nesta consulta. Isso não é normal e o escritório vai conferir.',
    );
  lines.push(
    '',
    'Isto é o que consta no sistema público do tribunal, sem interpretação. Para saber o que essa movimentação significa para o seu caso e quais são os próximos passos, responda FALAR COM A EQUIPE.',
  );
  return lines.join('\n');
}
