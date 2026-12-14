import { beforeAll, describe, expect, it } from 'vitest';
import type { ApiError } from '@/api/errors';
import { bn } from './bn';
import { en } from './en';
import { applyLanguage, i18n, initI18n } from './index';
import { errorText, fieldErrors, notificationText } from './text';

/** Every key's path and its string. */
function leaves(tree: object, path = ''): Map<string, string> {
  const out = new Map<string, string>();
  for (const [k, v] of Object.entries(tree)) {
    const key = path ? `${path}.${k}` : k;
    if (typeof v === 'string') out.set(key, v);
    else for (const [p, s] of leaves(v as object, key)) out.set(p, s);
  }
  return out;
}

/** What a string fills in: {{values}} and $t(nested) references. */
const slots = (text: string) =>
  [...text.matchAll(/\{\{[^}]+\}\}|\$t\([^,)]+/g)].map((m) => m[0]).sort();

describe('translations', () => {
  it('has every English key in Bengali, filling in the same values', () => {
    const english = leaves(en);
    const bengali = leaves(bn);
    expect([...bengali.keys()].sort()).toEqual([...english.keys()].sort());
    for (const [key, text] of english) {
      expect({ key, slots: slots(bengali.get(key) ?? '') }).toEqual({
        key,
        slots: slots(text),
      });
    }
  });

  // The glossary (docs/bengali-glossary.md): one word per idea, so a reader
  // never wonders whether two words mean two things.
  it('keeps to the glossary’s one word per idea', () => {
    const retired: Array<[RegExp, string]> = [
      [/অফার/, 'প্রস্তাব (offer)'],
      [/বিমা/, 'বীমা (insurance)'],
      [/রিজার্ভেশন/, 'বুকিং (booking)'],
      [/স্লট/, 'ইউনিট (unit)'],
      [/ডেলিভারি/, 'সরবরাহ (delivery)'],
      [/নোটিফিকেশন/, 'বিজ্ঞপ্তি (notification)'],
      [/পেআউট|রাউন্ড(?!িং)/, 'অর্থ প্রদান পর্ব (payout round)'],
      [/খামার আপডেট|খামার হালনাগাদ/, 'খামারের হালনাগাদ (farm update)'],
      [/দামের (ধাপ|একক)|সমাপনী দাম/, 'দর (price, tick, price unit, close)'],
      [/কেজির (পূর্ণ )?একক/, 'ইউনিট (a 100 kg unit)'],
      [/ধাপ (সরান|যোগ)|প্রতিটি ধাপে|শেষ ধাপের/, 'স্তর (fee slab)'],
      [/পরিচালক/, 'অপারেটর (warehouse operator)'],
    ];
    const found = [...leaves(bn)].flatMap(([key, text]) =>
      retired
        .filter(([re]) => re.test(text))
        .map(([, use]) => `${key}: use ${use}`),
    );
    expect(found).toEqual([]);
    // English: a booking holds units (never "reservation" or "slots").
    const shown = (text: string) =>
      text.replace(/\{\{[^}]*\}\}|\$t\([^)]*\)/g, '');
    const english = [...leaves(en)].filter(([, text]) =>
      /\b(reservations?|slots?)\b/i.test(shown(text)),
    );
    expect(english.map(([key]) => key)).toEqual([]);
  });
});

describe('formats in sentences', () => {
  it('are all ones the app registers', () => {
    const known = new Set([
      'number',
      'taka',
      'date',
      'datetime',
      'role',
      'word',
      'district',
      'measure',
      'alertRule',
    ]);
    const used = [...leaves(en).values()].flatMap((text) =>
      [...text.matchAll(/\{\{\s*\w+\s*,\s*(\w+)\s*\}\}/g)].map((m) => m[1]),
    );
    expect(used.filter((f) => !known.has(f!))).toEqual([]);
  });
});

describe('numbers put into sentences', () => {
  beforeAll(() => initI18n('en'));

  it('reads bare numbers in the reader’s digits, and leaves names, codes and written digits alone', async () => {
    const t = i18n.t.bind(i18n) as unknown as (
      key: string,
      values?: Record<string, unknown>,
    ) => string;
    await applyLanguage('bn');
    // A number sent as text, and one as a number.
    expect(t('audit.block', { n: '12' })).toBe('ব্লক ১২');
    expect(t('audit.block', { n: 4815 })).toBe('ব্লক ৪৮১৫');
    // Mixed text (a name with digits, an id) is someone's own: unchanged.
    expect(t('warehouse.sellerFound', { name: 'Seller 2' })).toBe(
      'Seller 2-এর জন্য রসিদ।',
    );
    // Digits written into the sentence itself stay: a phone number to copy.
    expect(t('errors.code.PHONE_INVALID')).toContain('01712345678');
    await applyLanguage('en');
    expect(t('audit.block', { n: 4815 })).toBe('block 4815');
  });

  it('names a surveillance rule from its value', async () => {
    const t = i18n.t.bind(i18n) as unknown as (
      key: string,
      values?: Record<string, unknown>,
    ) => string;
    const title = 'notifications.surveillance.alert.title';
    expect(t(title, { rule: 'price-move' })).toContain('Sudden Price Move');
    await applyLanguage('bn');
    expect(t(title, { rule: 'price-move' })).not.toContain('price-move');
    await applyLanguage('en');
    // A rule this app does not know yet keeps its value.
    expect(t(title, { rule: 'new-rule' })).toContain('new-rule');
  });
});

describe('server text in the reader’s language', () => {
  beforeAll(() => initI18n('en'));

  const locked: ApiError = {
    kind: 'rate-limited',
    status: 429,
    messages: ['Too many failed sign-in attempts. Try again in 2 minutes.'],
    code: 'ACCOUNT_LOCKED',
    details: { minutes: 2 },
  };

  it('words an error by its code, with its values and plurals', async () => {
    await applyLanguage('en');
    expect(errorText(locked, i18n)).toBe(
      'Too many failed sign-in attempts. Try again in 2 minutes.',
    );
    expect(errorText({ ...locked, details: { minutes: 1 } }, i18n)).toBe(
      'Too many failed sign-in attempts. Try again in 1 minute.',
    );
    // A quality measure by its code, in words.
    const over: ApiError = {
      kind: 'invalid',
      status: 422,
      messages: ['x'],
      code: 'READING_OVER_LIMIT',
      details: { measure: 'MOISTURE', value: '15.2', max: '14.0' },
    };
    expect(errorText(over, i18n)).toBe(
      'Moisture is 15.2, above this product’s limit of 14.0.',
    );
    await applyLanguage('bn');
    expect(errorText(over, i18n)).toContain('আর্দ্রতা');
    expect(errorText(locked, i18n)).toBe(
      'অনেকবার ভুল চেষ্টা হয়েছে। ২ মিনিট পরে আবার চেষ্টা করুন।',
    );
    expect(
      errorText(
        {
          kind: 'not-found',
          status: 404,
          messages: [],
          code: 'NO_DEMO_ACCOUNT',
          details: { role: 'warehouse' },
        },
        i18n,
      ),
    ).toBe('গুদাম অপারেটর-এর জন্য এখনও কোনো ডেমো অ্যাকাউন্ট নেই।');
  });

  it('words a status inside the sentence, and a missing one', async () => {
    const receipt: ApiError = {
      kind: 'conflict',
      status: 409,
      messages: ['This receipt is collected'],
      code: 'RECEIPT_WRONG_STATUS',
      details: { status: 'collected' },
    };
    await applyLanguage('bn');
    expect(errorText(receipt, i18n)).toBe('এই রসিদটি তুলে নেওয়া।');
    expect(
      errorText(
        {
          ...receipt,
          code: 'ORDER_NOT_OPEN',
          details: { status: null },
        },
        i18n,
      ),
    ).toBe('এই অর্ডারটি আর চালু নেই।');
  });

  it('lists each field an input check refused, and gives forms one per field', async () => {
    const invalid: ApiError = {
      kind: 'invalid',
      status: 400,
      messages: ['slots must not be less than 1', 'name must be a string'],
      code: 'INVALID_INPUT',
      details: {
        fields: [
          { field: 'slots', rule: 'min', limit: 1 },
          { field: 'name', rule: 'required' },
          { field: 'name', rule: 'text' },
        ],
      },
    };
    await applyLanguage('en');
    expect(errorText(invalid, i18n)).toBe(
      'Some details are missing or not valid: slots must be at least 1; name is required; name must be text',
    );
    await applyLanguage('bn');
    expect(fieldErrors(invalid, i18n)).toEqual({
      slots: 'slots কমপক্ষে ১ হতে হবে',
      name: 'name দিতে হবে',
    });
  });

  it('words each problem of a list by its own code', async () => {
    const list: ApiError = {
      kind: 'invalid',
      status: 422,
      messages: ['The bank list has problems'],
      code: 'BANK_LIST_INVALID',
      details: {
        problems: [
          {
            code: 'BANK_LIST_ENTRY_INVALID',
            message: 'bank_branches.json, bank 1: district_name',
            details: {
              file: 'bank_branches.json',
              entry: 'bank 1',
              field: 'district_name',
            },
          },
          {
            code: 'BANK_LIST_DUPLICATE',
            message: 'districts.json: BOGURA',
            details: { file: 'districts.json', value: 'BOGURA' },
          },
        ],
      },
    };
    await applyLanguage('bn');
    expect(errorText(list, i18n)).toBe(
      'কিছুই বদলানো হয়নি। ব্যাংক তালিকায় সমস্যা আছে: bank_branches.json, bank 1: district_name নেই বা ভুল; districts.json: BOGURA একাধিকবার আছে',
    );
    await applyLanguage('en');
    expect(errorText(list, i18n)).toContain(
      'bank_branches.json, bank 1: district_name',
    );
  });

  it('falls back to the server’s English, or in Bengali to the kind', async () => {
    // A ledger refusal: the contract's error name has no wording of its own.
    const ledger: ApiError = {
      kind: 'conflict',
      status: 409,
      messages: ['Wrong order status'],
      code: 'OrderNotOpen',
    };
    await applyLanguage('en');
    expect(errorText(ledger, i18n)).toBe('Wrong order status');
    expect(
      errorText({ kind: 'network', status: null, messages: [] }, i18n),
    ).toBe('Can’t reach WeGro. Check your internet connection and try again.');
    await applyLanguage('bn');
    expect(errorText(ledger, i18n)).toBe(bn.errors.kind.conflict);
  });

  const made = {
    kind: 'receipt.expiring' as const,
    title: 'Storage of 1200 MAIZE ends on 2026-10-18',
    body: 'Re-check and extend the receipt, sell, or collect the goods',
    params: {
      quantity: '1200',
      produce: 'Maize',
      produceBn: 'ভুট্টা',
      expiresOn: '2026-10-18',
    },
  };

  it('words a notification from its kind and values', async () => {
    await applyLanguage('en');
    expect(notificationText(made, i18n)).toEqual({
      title: 'Storage of 1,200 Maize ends on 18 Oct 2026',
      body: 'Re-check and extend the receipt, sell, or collect the goods',
    });
    await applyLanguage('bn');
    // Counts and dates in Bengali digits, the produce by its Bengali name.
    expect(notificationText(made, i18n).title).toBe(
      '১,২০০ ভুট্টা গুদামে রাখার মেয়াদ ১৮ অক্টোবর ২০২৬-এ শেষ হবে',
    );
    expect(
      notificationText(
        {
          kind: 'participant.registered',
          title: 'x',
          body: null,
          params: { role: 'buyer' },
        },
        i18n,
      ).title,
    ).toBe('নতুন নিবন্ধন যাচাইয়ের অপেক্ষায়: ক্রেতা');
  });

  it('names produce in the reader’s language', async () => {
    await applyLanguage('bn');
    expect(
      notificationText(
        {
          kind: 'receipt.issued',
          title: 'Warehouse receipt issued',
          body: '1200.5 MAIZE in storage',
          params: { quantity: '1200.5', produce: 'Maize', produceBn: 'ভুট্টা' },
        },
        i18n,
      ).body,
    ).toBe('১,২০০.৫ ভুট্টা গুদামে রাখা হয়েছে');
  });

  it('words why an order was stopped, in either language', async () => {
    const stopped = {
      kind: 'order.stopped' as const,
      title: 'x',
      body: null,
      params: {
        remaining: '200',
        product: 'Maize',
        productBn: 'ভুট্টা',
        reason: 'short_of_money',
      },
    };
    await applyLanguage('en');
    expect(notificationText(stopped, i18n)).toEqual({
      title: 'Your order for Maize was stopped with 200 kg not traded',
      body: 'Reason: not enough money for the fees. What it held is released.',
    });
    await applyLanguage('bn');
    expect(notificationText(stopped, i18n).body).toBe(
      'কারণ: ফি দেওয়ার মতো যথেষ্ট টাকা নেই। এর জন্য আলাদা রাখা অংশ ফেরত দেওয়া হয়েছে।',
    );
  });

  it('keeps the English of notifications saved before their values were', async () => {
    await applyLanguage('bn');
    expect(notificationText({ ...made, params: null }, i18n)).toEqual({
      title: made.title,
      body: made.body,
    });
  });

  it('does not let a value pull in other text', async () => {
    await applyLanguage('en');
    const sneaky = {
      ...made,
      params: { ...made.params, produce: '$t(roles.admin)' },
    };
    expect(notificationText(sneaky, i18n).title).toContain(
      '1,200 $t(roles.admin) ends',
    );
  });
});
