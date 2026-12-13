export interface ReceivedMessage {
  title: string;
  description: string;
}

export const receivedMessage = (emailDeliveryEnabled: boolean): ReceivedMessage => emailDeliveryEnabled
  ? {
      title: 'Confira seu e-mail.',
      description: 'Se os dados puderam ser recebidos, enviamos um link para confirmar o endereço informado.',
    }
  : {
      title: 'Pré-cadastro recebido!',
      description: 'Seu cadastro foi registrado com sucesso. Neste ambiente de homologação, nenhum e-mail de confirmação será enviado.',
    };
