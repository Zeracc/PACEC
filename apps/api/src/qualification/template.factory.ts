import { BadRequestException, Injectable } from '@nestjs/common';
import {
  createRepositories,
  getPrismaClient,
  type Repositories,
} from '@pacec/database';

const fallbackTemplates: Record<string, string> = {
  welcome:
    'Olá! Que bom ter você por aqui. 😊 Sou o assistente da PACEC e vou ajudar você a encontrar o serviço certo. O que você precisa hoje?\n\n{{services}}',
  service_menu: 'Certo. Escolha o serviço que deseja conhecer:\n{{services}}',
  service_menu_retry:
    'Não consegui identificar o serviço. Estes são os serviços disponíveis:\n{{services}}',
  service_declined:
    'Sem problema — você pode decidir com calma. Se quiser conhecer outra opção, escolha abaixo:\n{{services}}',
  service_estimate:
    'Perfeito! Para {{service}}, o investimento estimado é {{estimate}}. Quer continuar? Vou fazer algumas perguntas rápidas para entendermos sua necessidade e confirmar todos os detalhes.',
  service_menu_active_appointment:
    'Você possui uma reunião ativa. Responda CANCELAR antes de escolher outro serviço ou ATENDENTE para receber ajuda.',
  ask_name: 'Para começar, qual é o seu nome completo?',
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
    'Perfeito, registrei suas informações. Para validar a melhor estrutura da empresa, alinhar a atividade e esclarecer eventuais dúvidas, escolha um horário para uma breve reunião com nosso especialista.',
  meeting_slot_unavailable:
    'Esse horário acabou de ficar indisponível. Escolha uma destas novas opções:',
  meeting_reschedule_slots:
    'Claro. Escolha abaixo o novo horário para sua reunião. O horário atual será mantido até a confirmação da nova opção.',
  meeting_scheduled:
    'Sua reunião está agendada para {{date}}. Acesso/local: {{details}}. Caso queira remarcar ou cancelar, responda REMARCAR ou CANCELAR. Se tiver alguma dúvida sobre o encontro, descreva-a aqui; ela será registrada para o especialista.',
  meeting_rescheduled:
    'Sua reunião foi reagendada para {{date}}. Acesso/local: {{details}}. Enviaremos lembretes 24 horas e 1 hora antes do encontro.',
  meeting_status:
    'Sua reunião está agendada para {{date}}. Acesso/local: {{details}}. Caso queira remarcar ou cancelar, responda REMARCAR ou CANCELAR. Se tiver alguma dúvida sobre o encontro, descreva-a aqui; ela será registrada para o especialista.',
  meeting_question_recorded:
    'Sua dúvida foi registrada para o especialista. Sua reunião continua agendada para {{date}}. Acesso/local: {{details}}. Para alterar o horário, responda REMARCAR.',
  meeting_question_pending:
    'Sua dúvida foi registrada para o especialista. No momento não há uma reunião ativa. Para escolher um novo horário, responda REMARCAR.',
  meeting_canceled:
    'Sua reunião foi cancelada. Se quiser escolher um novo horário, responda REMARCAR. Para conhecer outro serviço, responda SERVIÇOS. Se precisar de atendimento humano, responda ATENDENTE.',
  meeting_canceled_status:
    'No momento não há uma reunião ativa. Para escolher um novo horário deste serviço, responda REMARCAR. Para conhecer outro serviço, responda SERVIÇOS. Se precisar de atendimento humano, responda ATENDENTE.',
  professional_question:
    'Registrei sua dúvida para que nosso especialista a avalie antes de avançarmos. Não vou antecipar uma orientação contábil, jurídica ou tributária sem análise. Vamos alinhar isso na reunião; continue a qualificação ou escolha abaixo o melhor horário.',
  invalid: 'Não consegui entender. {{guidance}}',
  human: 'Certo. Encaminhei sua conversa para um atendente.',
  opt_out:
    'Entendido. Não enviaremos novas mensagens automáticas. Para autorizar um novo atendimento, envie INICIAR.',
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
