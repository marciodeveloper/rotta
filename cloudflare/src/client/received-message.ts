export interface ReceivedMessage {
  title: string;
  description: string;
}

export const closedRegistrationMessage = {
  title: 'Pré-cadastro em preparação',
  description: 'Estamos preparando os últimos detalhes para receber os pré-cadastros da ROTTA. Em breve, você poderá se inscrever por aqui.',
  stepNotice: 'O envio do pré-cadastro estará disponível em breve.',
} as const;

export const formIntroDescription = (emailDeliveryEnabled: boolean): string => emailDeliveryEnabled
  ? 'Leva cerca de 5 minutos. Seus dados serão usados exclusivamente para confirmação e avaliação.'
  : 'Leva cerca de 5 minutos. Seus dados serão usados exclusivamente para receber e avaliar seu pré-cadastro.';

export const reviewInstruction = (emailDeliveryEnabled: boolean): string => emailDeliveryEnabled
  ? 'Confira cada seção. Após o envio, mandaremos um link de confirmação ao e-mail informado.'
  : 'Confira cada seção antes de concluir. O recebimento será informado nesta página.';

export const mediaUnavailableDescription = 'O envio de imagens estará disponível em uma próxima etapa.';

export const receivedMessage = (emailDeliveryEnabled: boolean): ReceivedMessage => emailDeliveryEnabled
  ? {
      title: 'Confira seu e-mail.',
      description: 'Se os dados puderam ser recebidos, enviamos um link para confirmar o endereço informado.',
    }
  : {
      title: 'Pré-cadastro recebido!',
      description: 'Seu cadastro foi registrado com sucesso. Nenhum e-mail de confirmação será enviado.',
    };
