import { describe, expect, it } from 'vitest';
import {
  closedRegistrationMessage,
  formIntroDescription,
  mediaUnavailableDescription,
  receivedMessage,
  reviewInstruction,
} from '../src/client/received-message';

describe('mensagem de sucesso do pré-cadastro', () => {
  it('informa que nenhum e-mail será enviado quando a entrega está desabilitada', () => {
    expect(receivedMessage(false)).toEqual({
      title: 'Pré-cadastro recebido!',
      description: 'Seu cadastro foi registrado com sucesso. Nenhum e-mail de confirmação será enviado.',
    });
  });

  it('preserva a orientação de conferir o e-mail quando a entrega está habilitada', () => {
    expect(receivedMessage(true)).toEqual({
      title: 'Confira seu e-mail.',
      description: 'Se os dados puderam ser recebidos, enviamos um link para confirmar o endereço informado.',
    });
  });

  it('usa comunicação pública sem termos técnicos quando o pré-cadastro está fechado', () => {
    expect(closedRegistrationMessage).toEqual({
      title: 'Pré-cadastro em preparação',
      description: 'Estamos preparando os últimos detalhes para receber os pré-cadastros da ROTTA. Em breve, você poderá se inscrever por aqui.',
      stepNotice: 'O envio do pré-cadastro estará disponível em breve.',
    });
    expect(formIntroDescription(false)).not.toContain('confirmação');
    expect(reviewInstruction(false)).toBe('Confira cada seção antes de concluir. O recebimento será informado nesta página.');
    expect(mediaUnavailableDescription).toBe('O envio de imagens estará disponível em uma próxima etapa.');
  });

  it('preserva as instruções de e-mail quando a entrega está habilitada', () => {
    expect(formIntroDescription(true)).toContain('confirmação');
    expect(reviewInstruction(true)).toContain('link de confirmação ao e-mail informado');
  });
});
