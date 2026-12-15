import { plainToInstance } from 'class-transformer';
import { IssueQualityCheckDto } from './quality-check.dto';

describe('a QC’s notes', () => {
  const notes = (value: unknown) =>
    plainToInstance(IssueQualityCheckDto, { notes: value }).notes;

  it('are tidied, and blank ones dropped', () => {
    expect(notes('  Dry,\n  clean  grain ')).toBe('Dry, clean grain');
    expect(notes('   ')).toBeNull();
    // Anything else is left for validation to refuse.
    expect(notes(12)).toBe(12);
  });
});
