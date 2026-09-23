export type AppointmentSlot = {
  startsAt: string;
  title: string;
  description: string;
};

/**
 * Converte a data e a hora digitadas (`<input type="datetime-local">`, sempre
 * "AAAA-MM-DDTHH:MM") para o instante correspondente **no fuso do
 * escritório**, não no do computador de quem digita.
 *
 * Sem isso, quem abre o painel de outro fuso marca uma hora e o servidor
 * entende outra, recusando por "fora do expediente" sem explicar o porquê.
 * O ajuste converge em duas passadas mesmo na virada do horário de verão:
 * cada passada mede o erro do palpite anterior olhando o mesmo instante pelo
 * fuso de destino.
 */
export function officeTimeToUtc(local: string, timeZone: string) {
  const parts = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})$/.exec(local.trim());
  if (!parts) return null;
  const [, year, month, day, hour, minute] = parts.map(Number) as [
    unknown,
    number,
    number,
    number,
    number,
    number,
  ];
  const wanted = Date.UTC(year, month - 1, day, hour, minute);
  let guess = wanted;
  for (let attempt = 0; attempt < 3; attempt += 1) {
    const measured = readInZone(new Date(guess), timeZone);
    if (measured === null) return null;
    guess += wanted - measured;
  }
  const result = new Date(guess);
  return Number.isNaN(result.getTime()) ? null : result;
}

function readInZone(instant: Date, timeZone: string) {
  const values = new Intl.DateTimeFormat('en-CA', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  })
    .formatToParts(instant)
    .filter((part) => part.type !== 'literal');
  const read = (type: string) =>
    Number(values.find((part) => part.type === type)?.value);
  const year = read('year');
  const month = read('month');
  const day = read('day');
  const hour = read('hour');
  const minute = read('minute');
  if ([year, month, day, hour, minute].some((value) => Number.isNaN(value)))
    return null;
  return Date.UTC(year, month - 1, day, hour, minute);
}

/**
 * Menor valor aceito pelo campo de data e hora: agora, no fuso do escritório.
 * Impede o caso mais comum do campo livre antigo, que era remarcar para uma
 * data já passada e só descobrir depois da recusa do servidor.
 */
export function officeNowForInput(now: Date, timeZone: string) {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  })
    .formatToParts(now)
    .filter((part) => part.type !== 'literal');
  const value = (type: string) =>
    parts.find((part) => part.type === type)?.value ?? '';
  return `${value('year')}-${value('month')}-${value('day')}T${value('hour')}:${value('minute')}`;
}
