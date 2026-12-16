import { beforeAll, describe, expect, it } from 'vitest';
import { applyLanguage, i18n, initI18n } from '@/i18n';
import { checkText, problemsOf } from './id-check-text';
import { parsePeopleSearch } from './people-search';
import { canManage, registrableRoles } from './permissions';
import type { IdCheck } from './person';

describe('the people list address', () => {
  it('keeps only filters the list understands', () => {
    expect(
      parsePeopleSearch({
        page: '3',
        role: 'seller',
        status: 'pending',
        district: 'BOGURA',
        q: ' 01712345678 ',
      }),
    ).toEqual({
      page: 3,
      role: 'seller',
      status: 'pending',
      district: 'BOGURA',
      q: '01712345678',
    });
    expect(
      parsePeopleSearch({
        page: '1',
        role: 'super_admin',
        status: 'gone',
        district: 'ATLANTIS',
        q: 'x'.repeat(101),
      }),
    ).toEqual({});
  });
});

describe('who manages and registers whom', () => {
  it('leaves staff to the super admin, everyone else to admins and the super admin', () => {
    expect(canManage('super_admin', 'accounts')).toBe(true);
    expect(canManage('admin', 'accounts')).toBe(false);
    expect(canManage('admin', 'seller')).toBe(true);
    expect(canManage('super_admin', 'seller')).toBe(true);
    expect(canManage('auditor', 'seller')).toBe(false);
  });

  it('lets admins register sellers, buyers and operators, and the super admin staff too', () => {
    expect(registrableRoles('admin')).toEqual(['seller', 'buyer', 'warehouse']);
    expect(registrableRoles('super_admin')).toContain('auditor');
    expect(registrableRoles('super_admin')).toContain('inspector');
    expect(registrableRoles('admin')).not.toContain('inspector');
    expect(canManage('admin', 'inspector')).toBe(false);
    expect(registrableRoles('super_admin')).toContain('lender');
    expect(registrableRoles('admin')).not.toContain('lender');
    expect(canManage('admin', 'lender')).toBe(false);
    expect(registrableRoles('super_admin')).toContain('seller');
    expect(registrableRoles('auditor')).toEqual([]);
  });
});

describe('ID check wording', () => {
  beforeAll(() => initI18n('en'));

  const differs: IdCheck = {
    code: 'NID_DISTRICT',
    result: 'warn',
    reason: 'NID_DISTRICT_DIFFERENT',
    message: 'NID was issued in a different district from the one given',
    params: { issued: 'DHAKA', given: 'BOGURA' },
  };

  it('words a reason with its values, districts by name', async () => {
    await applyLanguage('en');
    expect(checkText(differs, i18n.t)).toBe(
      'Issued in Dhaka, not Bogura. This happens when someone lives away from home.',
    );
    await applyLanguage('bn');
    expect(checkText(differs, i18n.t)).toContain('ঢাকা');
    expect(
      checkText(
        { ...differs, reason: 'AGE_UNDER', params: { min: 18 } },
        i18n.t,
      ),
    ).toBe('বয়স কমপক্ষে ১৮ বছর হতে হবে।');
  });

  it('keeps the English of checks saved before reasons were', async () => {
    await applyLanguage('bn');
    const { reason: _r, params: _p, ...old } = differs;
    expect(checkText(old, i18n.t)).toBe(differs.message);
  });

  it('puts the first failure of each detail under its field', async () => {
    await applyLanguage('en');
    const fail = (code: string, reason: IdCheck['reason']): IdCheck => ({
      code,
      result: 'fail',
      reason,
      message: '',
      params: { min: 18 },
    });
    expect(
      problemsOf(
        [
          fail('NID_FORMAT', 'NID_LENGTH'),
          fail('NID_BIRTH_YEAR', 'NID_BIRTH_YEAR_MISMATCH'),
          fail('AGE', 'AGE_UNDER'),
          differs,
        ],
        i18n.t,
      ),
    ).toEqual({
      nid: 'The NID must have 10 (smart card), 13 or 17 digits.',
      dateOfBirth: 'Must be at least 18 years old.',
    });
  });
});
