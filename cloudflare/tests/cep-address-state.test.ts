import { describe, expect, it } from 'vitest';
import {
  applyCepLookupFailure,
  applyCepLookupResult,
  createCepAddressState,
  hasMismatchedAutomaticFields,
  prepareCepInput,
  setManualAddressField,
  type CepLookupData,
} from '../src/client/cep-address-state';

const saoPaulo: CepLookupData = {
  postal_code: '01001000', street: 'Praça da Sé', neighborhood: 'Sé', city: 'São Paulo', state: 'SP',
};
const miguelPereira: CepLookupData = {
  postal_code: '26900000', street: '', neighborhood: '', city: 'Miguel Pereira', state: 'RJ',
};

describe('estado explícito do endereço por CEP', () => {
  it('remove rua e bairro automáticos ao trocar CEP específico por geral', () => {
    const state = createCepAddressState();
    prepareCepInput(state, '01001000');
    applyCepLookupResult(state, '01001000', saoPaulo);
    prepareCepInput(state, '26900000');
    applyCepLookupResult(state, '26900000', miguelPereira);

    expect(state.lookupStatus).toBe('partial');
    expect(state.fields.street).toEqual({ value: '', origin: 'empty', sourceCep: '26900000' });
    expect(state.fields.neighborhood).toEqual({ value: '', origin: 'empty', sourceCep: '26900000' });
    expect(state.fields.city).toEqual({ value: 'Miguel Pereira', origin: 'automatic', sourceCep: '26900000' });
    expect(state.fields.state.value).toBe('RJ');
    expect(hasMismatchedAutomaticFields(state)).toBe(false);
  });

  it('preenche campos ausentes ao trocar CEP geral por específico', () => {
    const state = createCepAddressState();
    prepareCepInput(state, '26900000');
    applyCepLookupResult(state, '26900000', miguelPereira);
    prepareCepInput(state, '01001000');
    applyCepLookupResult(state, '01001000', saoPaulo);

    expect(state.lookupStatus).toBe('complete');
    expect(state.fields.street.value).toBe('Praça da Sé');
    expect(state.fields.neighborhood.value).toBe('Sé');
  });

  it('preserva rua, bairro, número e complemento manuais e exige confirmação após mudança', () => {
    const state = createCepAddressState();
    prepareCepInput(state, '01001000');
    applyCepLookupResult(state, '01001000', saoPaulo);
    setManualAddressField(state, 'street', 'Rua conferida');
    setManualAddressField(state, 'neighborhood', 'Bairro conferido');
    setManualAddressField(state, 'street_number', '42');
    setManualAddressField(state, 'complement', 'Sala 3');
    prepareCepInput(state, '26900000');
    applyCepLookupResult(state, '26900000', miguelPereira);

    expect(state.manualConfirmationRequired).toBe(true);
    expect(state.fields.street).toEqual({ value: 'Rua conferida', origin: 'manual' });
    expect(state.fields.neighborhood).toEqual({ value: 'Bairro conferido', origin: 'manual' });
    expect(state.fields.street_number.value).toBe('42');
    expect(state.fields.complement.value).toBe('Sala 3');
    expect(state.fields.city.value).toBe('Miguel Pereira');
  });

  it.each(['not_found', 'unavailable'] as const)('limpa automáticos e preserva manuais em falha %s', (failure) => {
    const state = createCepAddressState();
    prepareCepInput(state, '01001000');
    applyCepLookupResult(state, '01001000', saoPaulo);
    setManualAddressField(state, 'street_number', '100');
    applyCepLookupFailure(state, '01001000', failure);

    expect(state.lookupStatus).toBe(failure);
    expect(state.appliedCep).toBeUndefined();
    expect(state.fields.street).toEqual({ value: '', origin: 'empty' });
    expect(state.fields.city).toEqual({ value: '', origin: 'empty' });
    expect(state.fields.street_number.value).toBe('100');
    expect(state.manualConfirmationRequired).toBe(true);
  });

  it('não exige consulta nem confirmação para endereço integralmente manual inicial', () => {
    const state = createCepAddressState();
    prepareCepInput(state, '27700000');
    setManualAddressField(state, 'street', 'Rua Manual');
    setManualAddressField(state, 'neighborhood', 'Centro');
    setManualAddressField(state, 'city', 'Vassouras');
    setManualAddressField(state, 'state', 'RJ');

    expect(state.manualConfirmationRequired).toBe(false);
    expect(state.lookupStatus).toBe('idle');
    expect(hasMismatchedAutomaticFields(state)).toBe(false);
  });
});
