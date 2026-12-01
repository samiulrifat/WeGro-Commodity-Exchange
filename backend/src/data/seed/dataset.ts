import { toCsv } from '../../common/csv';

/** What the seeder does with a seller's deposit after the import. */
export type Story =
  /** Issued and held: nothing sold yet. */
  | 'stored'
  /** Issued, then re-checked and its storage extended. */
  | 'rechecked'
  /** Listed, bought whole, paid, delivered, and the seller paid out. */
  | 'sold-and-paid-out'
  /** Listed; one deal paid and waiting for delivery, the rest still offered. */
  | 'part-sold'
  /** Listed; one deal waiting for the buyer's payment, one offer for the seller to decide. */
  | 'open-offers';

export interface DatasetDeposit {
  story: Story;
  /** WeGro id of the depositing seller. */
  sellerId: string;
  produceCode: string;
  /** Kilograms, as the receipt counts them. */
  quantity: number;
  /** Which of the sample warehouses takes it (0 or 1). */
  site: 0 | 1;
}

export interface Dataset {
  /** CSV text by file name, in the import's format. */
  files: Record<string, string>;
  deposits: DatasetDeposit[];
  /** WeGro ids by role, in order. */
  people: Record<string, string[]>;
  /** The two sellers who list produce of their own (no deposit). */
  outsideSellers: string[];
}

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

/** Every story, with the stored crop it uses. */
const STORIES: Array<[Story, string, number]> = [
  ['stored', 'PADDY', 4000],
  ['rechecked', 'WHEAT', 2500],
  ['sold-and-paid-out', 'MAIZE', 3000],
  ['part-sold', 'POTATO', 5000],
  ['open-offers', 'LENTIL', 2000],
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

/**
 * The sample world: staff, sellers who deposit crop, buyers, two sellers of
 * their own produce, an operator for each of two warehouses and a quality
 * inspector covering both; and one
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
  const person = (role: string) => {
    serial++;
    const id = `S-${role.toUpperCase().replace('_', '-')}-${String((byRole[role]?.length ?? 0) + 1).padStart(3, '0')}`;
    (byRole[role] ??= []).push(id);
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
  for (let i = 0; i < 3 * scale; i++) person('buyer');
  const outsideSellers = [person('seller'), person('seller')];
  for (const role of ['warehouse', 'warehouse']) person(role);
  // Last, so everyone before keeps the same made-up details.
  person('inspector');

  // One deposit per depositing seller, the stories in turn, alternating warehouses.
  const deposits = depositors.map((sellerId, i): DatasetDeposit => {
    const [story, produceCode, quantity] = STORIES[i % STORIES.length];
    return { story, sellerId, produceCode, quantity, site: (i % 2) as 0 | 1 };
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
    outsideSellers,
  };
}
