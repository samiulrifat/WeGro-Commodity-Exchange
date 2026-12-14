import { amountOf } from './amount';

describe('amountOf', () => {
  it('reads taka as typed, with commas and the sign, in poisha', () => {
    expect(amountOf(undefined)).toBeUndefined();
    expect(amountOf('  ')).toBeUndefined();
    expect(amountOf('৳ 30,500.50')).toBe(3_050_050n);
    expect(amountOf('maize')).toBeNull();
  });
});
