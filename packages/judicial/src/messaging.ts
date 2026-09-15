import type { compareSnapshots, JudicialSnapshot } from './index.js';

export type JudicialInteractive = {
  footer?: string;
  options: readonly { id: string; title: string }[];
};

// Meta limits reply button titles to 20 characters and footers to 60.
export const JUDICIAL_MENU: JudicialInteractive = {
  footer: 'Envie SAIR para não receber mensagens.',
  options: [
    { id: 'judicial:query', title: 'Consultar processo' },
    { id: 'judicial:team', title: 'Falar com a equipe' },
  ],
};

export function formatJudicialMenu(officeName: string) {
  return `Olá! Você está falando com ${officeName}.\n\nComo podemos ajudar?`;
}

export function parseJudicialCommand(text: string, selectionId?: string) {
  const value = text.trim().toUpperCase();
  if (/^(SAIR|PARAR|CANCELAR MENSAGENS)$/.test(value))
    return { kind: 'stop' } as const;
  // Buttons send their id; typed titles and numbers cover providers that render menus as text.
  if (
    selectionId === 'judicial:query' ||
    /^(1|CONSULTAR PROCESSO)$/.test(value)
  )
    return { kind: 'query', number: undefined } as const;
  if (selectionId === 'judicial:team' || /^(2|FALAR COM A EQUIPE)$/.test(value))
    return { kind: 'team' } as const;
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
