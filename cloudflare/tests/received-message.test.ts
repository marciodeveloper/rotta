import { describe, expect, it } from 'vitest';
import { receivedMessage } from '../src/client/received-message';

describe('mensagem de sucesso do pré-cadastro', () => {
  it('informa que nenhum e-mail será enviado quando a entrega está desabilitada', () => {
    expect(receivedMessage(false)).toEqual({
      title: 'Pré-cadastro recebido!',
      description: 'Seu cadastro foi registrado com sucesso. Neste ambiente de homologação, nenhum e-mail de confirmação será enviado.',
    });
  });

  it('preserva a orientação de conferir o e-mail quando a entrega está habilitada', () => {
    expect(receivedMessage(true)).toEqual({
      title: 'Confira seu e-mail.',
      description: 'Se os dados puderam ser recebidos, enviamos um link para confirmar o endereço informado.',
    });
  });
});
