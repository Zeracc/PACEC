import { BadRequestException } from '@nestjs/common';

export const onboardingDocumentTypes = ['IDENTITY', 'ADDRESS_PROOF'] as const;

const fieldLabels: Record<string, string> = {
  name: 'Nome completo',
  cpf: 'CPF',
  rg: 'RG',
  maritalStatus: 'Estado civil',
  profession: 'Profissão',
  email: 'E-mail',
  phone: 'Telefone',
  residentialAddress: 'Endereço residencial',
};

export function normalizeCpf(value: string) {
  return value.replace(/\D/g, '');
}

export type CpfValidationReason =
  'INVALID_LENGTH' | 'REPEATED_DIGITS' | 'INVALID_CHECK_DIGITS';

export function cpfValidationReason(value: string): CpfValidationReason | null {
  const cpf = normalizeCpf(value);
  if (cpf.length !== 11) return 'INVALID_LENGTH';
  if (/^(\d)\1{10}$/.test(cpf)) return 'REPEATED_DIGITS';
  const digit = (length: number) => {
    let sum = 0;
    for (let index = 0; index < length; index += 1) {
      sum += Number(cpf[index]) * (length + 1 - index);
    }
    const remainder = (sum * 10) % 11;
    return remainder === 10 ? 0 : remainder;
  };
  return digit(9) === Number(cpf[9]) && digit(10) === Number(cpf[10])
    ? null
    : 'INVALID_CHECK_DIGITS';
}

export function isValidCpf(value: string) {
  return cpfValidationReason(value) === null;
}

export function cleanText(value: unknown, field: string, max = 2_000) {
  const label = fieldLabels[field] ?? field;
  if (typeof value !== 'string')
    throw new BadRequestException(`${label} é obrigatório.`);
  const cleaned = [...value.trim()]
    .map((character) => {
      const code = character.charCodeAt(0);
      return code <= 31 || code === 127 ? ' ' : character;
    })
    .join('');
  if (!cleaned || cleaned.length > max) {
    throw new BadRequestException(`${label} é inválido.`);
  }
  return cleaned;
}

export function validatePartner(input: Record<string, unknown>) {
  const cpf = normalizeCpf(cleanText(input.cpf, 'cpf', 20));
  const cpfFailure = cpfValidationReason(cpf);
  if (cpfFailure) {
    const messages: Record<CpfValidationReason, string> = {
      INVALID_LENGTH: 'CPF inválido: informe exatamente 11 dígitos.',
      REPEATED_DIGITS:
        'CPF inválido: números com todos os dígitos iguais não são aceitos.',
      INVALID_CHECK_DIGITS:
        'CPF inválido: os dois dígitos verificadores não conferem.',
    };
    throw new BadRequestException({
      code: `ONBOARDING_CPF_${cpfFailure}`,
      field: 'cpf',
      message: messages[cpfFailure],
    });
  }
  const email = cleanText(input.email, 'email', 254).toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    throw new BadRequestException('E-mail inválido.');
  }
  const phone = cleanText(input.phone, 'phone', 30).replace(/\D/g, '');
  if (phone.length < 10 || phone.length > 15) {
    throw new BadRequestException('Telefone inválido.');
  }
  const participation = Number(input.participationPercentage);
  if (
    !Number.isFinite(participation) ||
    participation <= 0 ||
    participation > 100
  ) {
    throw new BadRequestException('Participação societária inválida.');
  }
  return {
    name: cleanText(input.name, 'name', 200),
    cpf,
    rg: cleanText(input.rg, 'rg', 30),
    maritalStatus: cleanText(input.maritalStatus, 'maritalStatus', 50),
    profession: cleanText(input.profession, 'profession', 120),
    email,
    phone,
    residentialAddress: cleanText(
      input.residentialAddress,
      'residentialAddress',
      500,
    ),
    participationBasisPoints: Math.round(participation * 100),
  };
}

export function safeFileName(value: string) {
  const clean = value.replace(/[^a-zA-Z0-9._-]/g, '_').slice(0, 180);
  return clean || 'documento';
}
