export type AddressFieldName = 'street' | 'street_number' | 'complement' | 'neighborhood' | 'city' | 'state';
export type ProviderAddressFieldName = Exclude<AddressFieldName, 'street_number' | 'complement'>;
export type AddressValueOrigin = 'empty' | 'automatic' | 'manual';
export type CepLookupStatus = 'idle' | 'loading' | 'complete' | 'partial' | 'not_found' | 'unavailable';

export interface CepLookupData {
  postal_code: string;
  street: string;
  neighborhood: string;
  city: string;
  state: string;
}

export interface AddressFieldState {
  value: string;
  origin: AddressValueOrigin;
  sourceCep?: string;
}

export interface CepAddressState {
  postalCode: string;
  appliedCep?: string;
  lookupStatus: CepLookupStatus;
  manualConfirmationRequired: boolean;
  fields: Record<AddressFieldName, AddressFieldState>;
}

export const addressFieldNames: readonly AddressFieldName[] = [
  'street', 'street_number', 'complement', 'neighborhood', 'city', 'state',
];

export const providerAddressFieldNames: readonly ProviderAddressFieldName[] = [
  'street', 'neighborhood', 'city', 'state',
];

const emptyField = (): AddressFieldState => ({ value: '', origin: 'empty' });

export const createCepAddressState = (): CepAddressState => ({
  postalCode: '',
  lookupStatus: 'idle',
  manualConfirmationRequired: false,
  fields: {
    street: emptyField(),
    street_number: emptyField(),
    complement: emptyField(),
    neighborhood: emptyField(),
    city: emptyField(),
    state: emptyField(),
  },
});

const hasManualValues = (state: CepAddressState): boolean => addressFieldNames.some(
  (field) => state.fields[field].origin === 'manual' && state.fields[field].value.length > 0,
);

const clearAutomaticFields = (state: CepAddressState): void => {
  providerAddressFieldNames.forEach((field) => {
    if (state.fields[field].origin !== 'manual') state.fields[field] = emptyField();
  });
};

export const prepareCepInput = (state: CepAddressState, postalCode: string): boolean => {
  if (state.postalCode === postalCode) return false;
  const changedFromResolvedCep = state.postalCode.length === 8 || state.appliedCep !== undefined;
  clearAutomaticFields(state);
  state.postalCode = postalCode;
  state.appliedCep = undefined;
  state.lookupStatus = 'idle';
  if (changedFromResolvedCep && hasManualValues(state)) state.manualConfirmationRequired = true;
  return true;
};

export const beginCepLookup = (state: CepAddressState, postalCode: string): void => {
  state.postalCode = postalCode;
  state.lookupStatus = 'loading';
};

export const setManualAddressField = (state: CepAddressState, field: AddressFieldName, value: string): void => {
  state.fields[field] = value.length > 0 ? { value, origin: 'manual' } : emptyField();
  if (!hasManualValues(state)) state.manualConfirmationRequired = false;
};

export const applyCepLookupResult = (state: CepAddressState, postalCode: string, data: CepLookupData): void => {
  providerAddressFieldNames.forEach((field) => {
    const current = state.fields[field];
    if (current.origin === 'manual') return;
    const value = data[field]?.trim() ?? '';
    state.fields[field] = value
      ? { value, origin: 'automatic', sourceCep: postalCode }
      : { value: '', origin: 'empty', sourceCep: postalCode };
  });
  state.postalCode = postalCode;
  state.appliedCep = postalCode;
  state.lookupStatus = providerAddressFieldNames.every((field) => Boolean(data[field]?.trim())) ? 'complete' : 'partial';
};

export const applyCepLookupFailure = (
  state: CepAddressState,
  postalCode: string,
  status: Extract<CepLookupStatus, 'not_found' | 'unavailable'>,
): void => {
  clearAutomaticFields(state);
  state.postalCode = postalCode;
  state.appliedCep = undefined;
  state.lookupStatus = status;
  if (hasManualValues(state)) state.manualConfirmationRequired = true;
};

export const hasMismatchedAutomaticFields = (state: CepAddressState): boolean => providerAddressFieldNames.some((field) => {
  const current = state.fields[field];
  return current.origin === 'automatic' && current.sourceCep !== state.postalCode;
});
