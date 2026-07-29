import { BadRequestException, Injectable } from '@nestjs/common';
import { createRepositories, getPrismaClient } from '@pacec/database';

const fallbackTemplates: Record<string, string> = {
  welcome:
    'Olá! Sou o assistente virtual. Qual serviço você procura?\n{{services}}',
  ask_activity: 'Qual será a atividade principal da empresa?',
  ask_city:
    'Em qual cidade e estado a empresa será aberta? Exemplo: Campinas/SP',
  ask_revenue: 'Qual é o faturamento mensal estimado em reais?',
  ask_partners: 'Quantos sócios a empresa terá?',
  ask_employees: 'A empresa terá funcionários? Responda sim ou não.',
  ask_deadline: 'Em qual prazo você pretende abrir a empresa?',
  confirm:
    'Confirme os dados respondendo sim. Se precisar alterar, escreva “corrigir atividade”, “corrigir cidade”, “corrigir faturamento”, “corrigir sócios”, “corrigir funcionários” ou “corrigir prazo”.',
  qualified:
    'Perfeito! Seus dados foram registrados. Um especialista continuará o atendimento.',
  invalid: 'Não consegui entender. {{guidance}}',
  human: 'Certo. Encaminhei sua conversa para um atendente.',
  opt_out: 'Entendido. Não enviaremos novas mensagens automáticas.',
};

@Injectable()
export class MessageTemplateFactory {
  async render(
    organizationId: string,
    code: string,
    variables: Record<string, string> = {},
  ) {
    const template = await createRepositories(
      getPrismaClient(),
    ).templates.findCurrent({ organizationId }, code);
    let result = template?.content ?? fallbackTemplates[code];
    if (!result) throw new BadRequestException(`Template ${code} not found.`);

    result = result.replace(
      /\{\{([a-zA-Z0-9_]+)\}\}/g,
      (_match, name: string) => {
        const value = variables[name];
        if (value === undefined) {
          throw new BadRequestException(`Missing template variable: ${name}.`);
        }
        return value;
      },
    );
    return result;
  }
}
