import { toCsv } from '../../common/csv';

/** What the seeder does with a seller's deposit after the import. */
export type Story =
  /** Issued and held: nothing sold yet; a tonne asked for, waiting at the gate. */
  | 'stored'
  /** Issued, re-checked and its storage extended; 400 kg collected. */
  | 'rechecked'
  /** Part of it asked for and bought whole at the opening price. */
  | 'traded'
  /** An ask partly filled by a bid, the rest still waiting; a collection disputed. */
  | 'part-sold'
  /** An ask above the price and a bid below it, both waiting. */
  | 'open-orders';

export interface DatasetDeposit {
  story: Story;
  /** WeGro id of the depositing seller. */
  sellerId: string;
  /** The standard product taken in, and its crop. */
  productCode: string;
  produceCode: string;
  /** Kilograms, as the receipt counts them. */
  quantity: number;
  /** Which of the sample warehouses takes it (0 or 1): the product's. */
  site: 0 | 1;
  /** WeGro id of the buyer who bids on it, in the stories with a bid. */
  buyerId?: string;
}

export interface Dataset {
  /** CSV text by file name, in the import's format. */
  files: Record<string, string>;
  deposits: DatasetDeposit[];
  /**
   * WeGro ids by role, in order; the market's past has its own groups,
   * `farmer` (sellers) and `trader` (buyers).
   */
  people: Record<string, string[]>;
  /**
   * The partner bank's staff member, in the people file's columns: the
   * seed registers them at the bank itself, as the import has no bank.
   */
  lenderStaff: string[];
}

/** The sample partner bank, by its code on the bank list (Bangladesh Krishi Bank). */
export const SAMPLE_BANK = {
  bankCode: 35,
  nameBn: 'বাংলাদেশ কৃষি ব্যাংক',
} as const;

const FIRST = [
  'Rahim',
  'Karim',
  'Abdul',
  'Shafiq',
  'Nasrin',
  'Fatema',
  'Jamal',
  'Rafiq',
  'Shirin',
  'Mokbul',
  'Hasina',
  'Anwar',
  'Rokeya',
  'Selim',
  'Monir',
  'Rina',
  'Babul',
  'Shahana',
  'Kamal',
  'Laila',
  'Habib',
  'Sufia',
  'Mizan',
  'Parvin',
];
const LAST = [
  'Uddin',
  'Mia',
  'Hossain',
  'Begum',
  'Akter',
  'Rahman',
  'Islam',
  'Sarkar',
  'Mondal',
  'Sheikh',
  'Khatun',
  'Alam',
  'Chowdhury',
  'Pramanik',
  'Bepari',
];
const DISTRICTS = ['BOGURA', 'RANGPUR', 'DINAJPUR', 'RAJSHAHI', 'NAOGAON'];

/**
 * Each story's product, crop, kilograms (whole units: see the seeder's UNIT_KG) and warehouse
 * (0 Bogura, 1 Rangpur). Deposits that are not whole lots share lots: at
 * Bogura the paddy fills lots 1-4 and 3 units of lot 5, whose other 7
 * units take maize: two depositors' crop, and two products, in one lot.
 */
const STORIES: Array<[Story, string, string, number, 0 | 1]> = [
  ['stored', 'PADDY-BRRI28-BOG', 'PADDY', 4300, 0],
  ['rechecked', 'WHEAT-RNG', 'WHEAT', 2400, 1],
  ['traded', 'MAIZE-BOG', 'MAIZE', 3300, 0],
  ['part-sold', 'WHEAT-RNG', 'WHEAT', 4900, 1],
  ['open-orders', 'MAIZE-BOG', 'MAIZE', 1700, 0],
];

/** Small deterministic generator (mulberry32): the same data every run. */
function random(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** The stories with a bid: each takes the next buyer, three per showcase. */
/** The people who made the market's past (the same at every size). */
export const MARKET_FARMERS = 4;
export const MARKET_TRADERS = 4;

const BIDDING = new Set<Story>(['traded', 'part-sold', 'open-orders']);

/**
 * The sample world: staff, sellers who deposit crop, buyers, an operator for
 * each of two warehouses and a quality inspector covering both; and one
 * deposit per depositing seller, cycling through the stories. `scale`
 * multiplies depositors, buyers and deposits (1 = showcase, 5 = large).
 */
export function buildDataset(scale: number): Dataset {
  const next = random(20261128);
  const pick = <T>(list: readonly T[]) =>
    list[Math.floor(next() * list.length)];
  const people: string[][] = [];
  const byRole: Record<string, string[]> = {};
  let serial = 0;
  // `group`: where the seed finds them (the market's farmers and traders
  // are sellers and buyers kept apart from the stories').
  const person = (role: string, group = role) => {
    serial++;
    const id = `S-${group.toUpperCase().replace('_', '-')}-${String((byRole[group]?.length ?? 0) + 1).padStart(3, '0')}`;
    (byRole[group] ??= []).push(id);
    const year = 1965 + Math.floor(next() * 35);
    const month = String(1 + Math.floor(next() * 12)).padStart(2, '0');
    const day = String(1 + Math.floor(next() * 28)).padStart(2, '0');
    const district = pick(DISTRICTS);
    people.push([
      id,
      role,
      `${pick(FIRST)} ${pick(LAST)}`,
      `0181${String(serial).padStart(7, '0')}`,
      // A 10-digit smart-card number: first digit 1-9, the rest varied.
      `${1 + Math.floor(next() * 9)}${String(Math.floor(next() * 1e9)).padStart(9, '0')}`,
      `${year}-${month}-${day}`,
      district,
      `Village ${serial}, ${district.charAt(0)}${district.slice(1).toLowerCase()}`,
      '',
    ]);
    return id;
  };

  for (const role of ['admin', 'admin', 'accounts', 'accounts', 'auditor']) {
    person(role);
  }
  const depositors = Array.from({ length: STORIES.length * scale }, () =>
    person('seller'),
  );
  for (let i = 0; i < BIDDING.size * scale; i++) person('buyer');
  for (const role of ['warehouse', 'warehouse']) person(role);
  person('inspector');
  // Last, so everyone before keeps the same made-up details: the market's
  // past, farmers who bring crop in and traders who buy and sell it on.
  for (let i = 0; i < MARKET_FARMERS; i++) person('seller', 'farmer');
  for (let i = 0; i < MARKET_TRADERS; i++) person('buyer', 'trader');
  // After them all, for the same reason: the partner bank's staff member.
  person('lender');
  const lenderStaff = people.pop()!;
  // Later still: the office staff who take a WeGro loan's first steps.
  person('operations');
  person('crm');
  // And after them, the one who settles WeGro loans with crop.
  person('output');

  // One deposit per depositing seller, the stories in turn; each bid by a
  // buyer of its own.
  let bidders = 0;
  const deposits = depositors.map((sellerId, i): DatasetDeposit => {
    const [story, productCode, produceCode, quantity, site] =
      STORIES[i % STORIES.length];
    const deposit = {
      story,
      sellerId,
      productCode,
      produceCode,
      quantity,
      site,
    };
    return BIDDING.has(story)
      ? { ...deposit, buyerId: byRole.buyer[bidders++] }
      : deposit;
  });

  return {
    files: {
      'people.csv': toCsv(
        [
          'id',
          'role',
          'full_name',
          'phone',
          'nid',
          'date_of_birth',
          'district',
          'address',
          'acknowledge_flags',
        ],
        people,
      ),
    },
    deposits,
    people: byRole,
    lenderStaff,
  };
}
