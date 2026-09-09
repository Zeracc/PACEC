import { BadRequestException } from '@nestjs/common';
import { describe, expect, test } from 'bun:test';

import { onboardingMessages } from './onboarding-messages.js';
import {
  cleanText,
  cpfValidationReason,
  isValidCpf,
  normalizeCpf,
  safeFileName,
  validatePartner,
} from './onboarding-validation.js';

describe('company onboarding validation', () => {
  test.each(['529.982.247-25', '111.444.777-35'])(
    'accepts valid CPF %s',
    (cpf) => {
      expect(isValidCpf(cpf)).toBe(true);
    },
  );

  test.each(['000.000.000-00', '529.982.247-24', '123'])(
    'rejects invalid CPF %s',
    (cpf) => {
      expect(isValidCpf(cpf)).toBe(false);
    },
  );

  test('normalizes CPF before persistence', () => {
    expect(normalizeCpf('529.982.247-25')).toBe('52998224725');
  });

  test('explains CPF failures without exposing the submitted document', () => {
    expect(cpfValidationReason('123')).toBe('INVALID_LENGTH');
    expect(cpfValidationReason('000.000.000-00')).toBe('REPEATED_DIGITS');
    expect(cpfValidationReason('529.982.247-24')).toBe('INVALID_CHECK_DIGITS');
    expect(cpfValidationReason('529.982.247-25')).toBeNull();
  });

  test('returns a structured CPF validation code for the UI and logs', () => {
    try {
      validatePartner({
        name: 'Maria',
        cpf: '529.982.247-24',
        rg: '123',
        maritalStatus: 'Solteira',
        profession: 'Contadora',
        email: 'maria@example.com',
        phone: '11999999999',
        residentialAddress: 'Rua Um',
        participationPercentage: 50,
      });
      throw new Error('Expected CPF validation to fail.');
    } catch (error) {
      expect(error).toBeInstanceOf(BadRequestException);
      expect((error as BadRequestException).getResponse()).toEqual({
        code: 'ONBOARDING_CPF_INVALID_CHECK_DIGITS',
        field: 'cpf',
        message: 'CPF inválido: os dois dígitos verificadores não conferem.',
      });
    }
  });

  test('validates and normalizes all partner fields', () => {
    expect(
      validatePartner({
        name: ' Maria Silva ',
        cpf: '529.982.247-25',
        rg: '12.345.678-9',
        maritalStatus: 'Solteira',
        profession: 'Contadora',
        email: 'MARIA@example.com',
        phone: '(11) 99999-9999',
        residentialAddress: 'Rua Um, 10',
        participationPercentage: '50.25',
      }),
    ).toMatchObject({
      name: 'Maria Silva',
      cpf: '52998224725',
      email: 'maria@example.com',
      phone: '11999999999',
      participationBasisPoints: 5025,
    });
  });

  test('rejects invalid email, phone and participation', () => {
    const base = {
      name: 'Maria',
      cpf: '52998224725',
      rg: '123',
      maritalStatus: 'Solteira',
      profession: 'Contadora',
      email: 'invalid',
      phone: '123',
      residentialAddress: 'Rua Um',
      participationPercentage: 0,
    };
    expect(() => validatePartner(base)).toThrow();
  });

  test('removes control characters from public text', () => {
    expect(cleanText('Empresa\u0000 Segura', 'name')).toBe('Empresa  Segura');
  });

  test('sanitizes uploaded file names', () => {
    expect(safeFileName('../../CNH da Maria.pdf')).toBe(
      '.._.._CNH_da_Maria.pdf',
    );
  });
});

describe('onboarding WhatsApp messages', () => {
  test('release message explains the independent partner flow and keeps one link', () => {
    const message = onboardingMessages.released(
      'https://app.example/cadastro/token',
    );
    expect(message.match(/https:\/\//g)).toHaveLength(1);
    expect(message).toContain('cadastre todos os sócios');
    expect(message).toContain('qualquer ordem');
    expect(message).toContain('mesmo link desta conversa');
  });

  test('issue message contains the specific correction', () => {
    expect(
      onboardingMessages.issue(
        'CNH ilegível',
        'https://app.example/cadastro/token',
      ),
    ).toContain('CNH ilegível');
  });
});
