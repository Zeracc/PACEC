export const onboardingMessages = {
  released: (url: string) =>
    `Pagamento confirmado! Agora vamos cuidar do cadastro da sua empresa. 😊\n\nNo link seguro abaixo, cadastre todos os sócios e envie os documentos de todos os sócios. Os sócios e arquivos podem ser adicionados em qualquer ordem.\n\n${url}\n\nVocê pode fechar a página e continuar depois pelo mesmo link desta conversa.`,
  incomplete: (url: string) =>
    `Seu cadastro ainda não foi concluído. Continue de onde parou pelo link seguro:\n\n${url}`,
  issue: (description: string, url: string) =>
    `Precisamos de uma correção no cadastro:\n\n- ${description}\n\nAcesse o link seguro para corrigir e reenviar:\n${url}`,
  received:
    'Tudo certo! Recebemos seu cadastro e os documentos. 💚\n\nNossa equipe vai conferir as informações e manter você atualizado por esta conversa no WhatsApp. Se precisarmos de algum ajuste, avisaremos por aqui.',
  approved:
    'Cadastro e documentos aprovados. Seu processo seguirá para abertura.',
  completed: 'Seu processo de abertura foi concluído.',
} as const;
