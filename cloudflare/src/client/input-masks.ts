export const digitsOnly = (value: string, maximum: number): string => value.replace(/\D/g, '').slice(0, maximum);

export const formatBrazilianPhone = (value: string): string => {
  const digits = digitsOnly(value, 11);
  if (!digits) return '';
  if (digits.length === 1) return `(${digits}`;
  const area = digits.slice(0, 2);
  const subscriber = digits.slice(2);
  if (!subscriber) return `(${area})`;
  const firstLength = digits.length === 11 ? 5 : 4;
  const first = subscriber.slice(0, firstLength);
  const second = subscriber.slice(firstLength, firstLength + 4);
  return `(${area}) ${first}${second ? `-${second}` : ''}`;
};

export const formatPostalCode = (value: string): string => {
  const digits = digitsOnly(value, 8);
  return digits.length > 5 ? `${digits.slice(0, 5)}-${digits.slice(5)}` : digits;
};

interface MaskableInput {
  value: string;
  selectionStart: number | null;
  setSelectionRange(start: number, end: number): void;
}

export const applyDigitMask = (input: MaskableInput, formatter: (value: string) => string): void => {
  const selection = input.selectionStart ?? input.value.length;
  const digitsBeforeCursor = input.value.slice(0, selection).replace(/\D/g, '').length;
  const formatted = formatter(input.value);
  input.value = formatted;
  let cursor = 0;
  let seen = 0;
  while (cursor < formatted.length && seen < digitsBeforeCursor) {
    if (/\d/.test(formatted[cursor] ?? '')) seen += 1;
    cursor += 1;
  }
  try { input.setSelectionRange(cursor, cursor); } catch { /* Tipos de entrada sem seleção não chegam aqui. */ }
};
