// Limites do WhatsApp (Meta): o nome vira o título da linha da lista e a
// descrição vira o subtítulo. O mesmo limite é validado na API
// (apps/juridico-api/src/judicial-services.controller.ts).
export const serviceNameLimit = 24;
export const serviceDescriptionLimit = 72;

export type CatalogService = {
  id: string;
  name: string;
  description: string | null;
  isActive: boolean;
  meetingDurationMinutes: number;
  meetingLeadTimeHours: number;
};

export type CatalogServiceInput = {
  name: string;
  description: string;
  meetingDurationMinutes: number;
  meetingLeadTimeHours: number;
};

/** Mensagem de erro para o formulário, ou null quando os dados servem. */
export function validateCatalogService(
  input: CatalogServiceInput,
): string | null {
  const name = input.name.trim();
  if (name.length < 2) return 'Informe o nome do serviço.';
  if (name.length > serviceNameLimit)
    return `O nome precisa ter no máximo ${serviceNameLimit} caracteres para caber no menu do WhatsApp.`;
  if (input.description.trim().length > serviceDescriptionLimit)
    return `A descrição precisa ter no máximo ${serviceDescriptionLimit} caracteres.`;
  if (
    !Number.isInteger(input.meetingDurationMinutes) ||
    input.meetingDurationMinutes < 15 ||
    input.meetingDurationMinutes > 240
  )
    return 'A duração precisa ficar entre 15 e 240 minutos.';
  if (
    !Number.isInteger(input.meetingLeadTimeHours) ||
    input.meetingLeadTimeHours < 0 ||
    input.meetingLeadTimeHours > 168
  )
    return 'A antecedência precisa ficar entre 0 e 168 horas.';
  return null;
}

export function describeCatalogService(service: CatalogService) {
  const parts = [
    `${service.meetingDurationMinutes} min`,
    service.meetingLeadTimeHours
      ? `antecedência de ${service.meetingLeadTimeHours} h`
      : 'sem antecedência mínima',
  ];
  if (service.description) parts.unshift(service.description);
  return parts.join(' · ');
}
