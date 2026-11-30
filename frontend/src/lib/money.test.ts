import { describe, expect, it } from 'vitest';
import { toPoisha, toTaka, typedTaka } from './money';

describe('money', () => {
  it('counts in whole poisha, never in floating point', () => {
    expect(toPoisha('20000.05')).toBe(2_000_005n);
    expect(toPoisha('0.1')).toBe(10n);
    expect(toPoisha('-12.50')).toBe(-1250n);
    expect(toPoisha('ten taka')).toBe(0n);
    expect(toTaka(2_000_005n)).toBe('20000.05');
    expect(toTaka(-1250n)).toBe('-12.50');
  });

  it('reads what a person typed: Bengali digits and commas, at most two decimals', () => {
    expect(typedTaka('১,০০,০০০')).toBe('100000');
    expect(typedTaka('৳ 31.5')).toBe('31.5');
    expect(typedTaka('12.345')).toBeNull();
    expect(typedTaka('012')).toBeNull();
  });
});
