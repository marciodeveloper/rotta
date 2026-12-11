import { describe, expect, it } from 'vitest';
import { digitsOnly, formatBrazilianPhone, formatPostalCode } from '../src/client/input-masks';

describe('Brazilian input masks', () => {
  it('formats fixed and mobile phones while discarding non-digits', () => {
    expect(formatBrazilianPhone('2433334444')).toBe('(24) 3333-4444');
    expect(formatBrazilianPhone('24999998888')).toBe('(24) 99999-8888');
    expect(formatBrazilianPhone('(24) abc 99999-888899')).toBe('(24) 99999-8888');
  });

  it('supports progressive typing, deletion and paste', () => {
    expect(formatBrazilianPhone('2')).toBe('(2');
    expect(formatBrazilianPhone('(24')).toBe('(24)');
    expect(formatBrazilianPhone('(24) 999')).toBe('(24) 999');
    expect(formatBrazilianPhone('(24) 9999')).toBe('(24) 9999');
    expect(digitsOnly('a1b2c3', 2)).toBe('12');
  });

  it('formats CEP and limits it to eight digits', () => {
    expect(formatPostalCode('27700000')).toBe('27700-000');
    expect(formatPostalCode('27.700-00099')).toBe('27700-000');
    expect(formatPostalCode('27700')).toBe('27700');
  });
});
