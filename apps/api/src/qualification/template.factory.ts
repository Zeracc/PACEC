import { BadRequestException, Injectable } from '@nestjs/common';
import {
  createRepositories,
  getPrismaClient,
  type Repositories,
} from '@pacec/database';

const fallbackTemplates: Record<string, string> = {
  welcome:
    'Olá! Sou o assistente virtual. Qual serviço você procura?\n{{services}}',
  ask_activity: 'Qual será a atividade principal da empresa?',
  ask_city:
    'Em qual cidade e estado a empresa será aberta? Exemplo: Campinas/SP. Se souber apenas a cidade, pode enviar que perguntarei o estado em seguida.',
  ask_state_region:
    'Recebi a cidade {{city}}, mas ainda preciso do estado. Primeiro, selecione a região:',
  ask_state: 'Agora selecione o estado onde fica {{city}}:',
  ask_revenue: 'Qual é o faturamento mensal estimado em reais?',
  ask_partners: 'Quantos sócios a empresa terá?',
  ask_employees: 'A empresa pretende contratar funcionários?',
  ask_deadline:
    'Em qual data você pretende iniciar o processo? Informe no formato DD/MM/AAAA.',
  ask_notes: 'Deseja acrescentar alguma observação antes de revisar os dados?',
  ask_notes_detail: 'Certo. Escreva agora a observação que deseja registrar.',
  confirm: 'Revise os dados informados:\n\n{{summary}}\n\nEstá tudo correto?',
  choose_correction: 'Qual informação você deseja corrigir?',
  qualified:
    'Perfeito! Seus dados foram registrados. Um especialista continuará o atendimento.',
  meeting_slots:
    'Perfeito! Para concluir este serviço, precisamos de uma reunião com o sócio administrador. Escolha um horário:',
  meeting_slot_unavailable:
    'Esse horário acabou de ficar indisponível. Escolha uma destas novas opções:',
  meeting_scheduled:
    'Reunião agendada para {{date}}. Enviaremos um lembrete antes do horário.',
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
    repositories?: Repositories,
  ) {
    const template = await (
      repositories ?? createRepositories(getPrismaClient())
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
