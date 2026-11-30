import {
  NotFoundException,
  UnprocessableEntityException,
} from '@nestjs/common';
import { CodeList } from './code-list';

const entry = (
  code: string,
  name: string,
  sortOrder: number,
  active = true,
) => ({
  code,
  name,
  active,
  sortOrder,
});

describe('CodeList', () => {
  const list = new CodeList<ReturnType<typeof entry>>('produce type');

  beforeEach(() => {
    list.load([
      entry('WHEAT', 'Wheat', 2),
      entry('MAIZE', 'Maize', 1),
      entry('BARLEY', 'Barley', 2),
      entry('OLD', 'Old crop', 0, false),
    ]);
  });

  it('sorts by sort order, then name, and hides inactive entries unless asked', () => {
    expect(list.list().map((e) => e.code)).toEqual([
      'MAIZE',
      'BARLEY',
      'WHEAT',
    ]);
    expect(list.list(true).map((e) => e.code)).toEqual([
      'OLD',
      'MAIZE',
      'BARLEY',
      'WHEAT',
    ]);
  });

  it('reuses the sorted list until something changes', () => {
    const first = list.list();
    expect(list.list()).toBe(first);
    list.put(entry('RYE', 'Rye', 3));
    expect(list.list()).not.toBe(first);
    expect(list.list().at(-1)!.code).toBe('RYE');
  });

  it('hands out frozen entries', () => {
    expect(Object.isFrozen(list.get('MAIZE'))).toBe(true);
  });

  it('answers 404 for a missing entry and 422 for a bad reference', () => {
    expect(() => list.find('NOPE')).toThrow(NotFoundException);
    expect(() => list.requireActive('NOPE')).toThrow(
      UnprocessableEntityException,
    );
    expect(() => list.requireActive('OLD')).toThrow('no longer in use');
    expect(list.requireActive('MAIZE').name).toBe('Maize');
  });
});
