import { id as keccakText } from 'ethers';
import {
  actor,
  fakeQueryBuilder,
  fakeRepo,
  fakeTx,
  revert,
  Role,
  uniqueViolation,
} from '../../../test/support/unit';
import { uuidToBytes32 } from '../../blockchain/utils/ids';
import {
  type Lender,
  LenderKind,
  WEGRO_LENDER_ID,
} from './entities/lender.entity';
import {
  lenderFingerprint,
  lenderHash,
  LendersService,
} from './lenders.service';

const SUPER = actor(Role.SUPER_ADMIN, { keyIndex: 0 });
const BANK_ID = '7d3f2c1a-0b4e-4f6a-9c8d-1e2f3a4b5c6d';
const STAFF_ID = '1b2c3d4e-0b4e-4f6a-9c8d-1e2f3a4b5c6d';

const WEGRO: Lender = {
  id: WEGRO_LENDER_ID,
  kind: LenderKind.WEGRO,
  bankCode: null,
  name: 'WeGro',
  nameBn: 'WeGro',
  active: true,
  detailsHash: keccakText('WeGro'),
  onLedger: true,
  addedById: null,
} as Lender;

function bankRow(over: Partial<Lender> = {}): Lender {
  const row = {
    id: BANK_ID,
    kind: LenderKind.BANK,
    bankCode: 35,
    name: 'BANGLADESH KRISHI BANK',
    nameBn: 'বাংলাদেশ কৃষি ব্যাংক',
    active: true,
    onLedger: true,
    addedById: SUPER.id,
    ...over,
  } as Lender;
  row.detailsHash ??= lenderFingerprint(row);
  return row;
}

/** Lenders and staff in memory; the ledger's events are not replayed. */
function setup(
  rows: Lender[] = [WEGRO],
  people: Array<{ id: string; role: Role; lenderId: string | null }> = [],
) {
  const store = [...rows];
  const find = (where: Partial<Lender>) =>
    store.find((r) =>
      Object.entries(where).every(([k, v]) => r[k as keyof Lender] === v),
    ) ?? null;
  const lenders = fakeRepo({
    create: jest.fn((x: Partial<Lender>) => ({ ...x }) as Lender),
    findOneBy: jest.fn((w: Partial<Lender>) => Promise.resolve(find(w))),
    existsBy: jest.fn((w: Partial<Lender>) => Promise.resolve(!!find(w))),
    insert: jest.fn((row: Lender) => {
      store.push(row);
      return Promise.resolve({});
    }),
    update: jest.fn(({ id }: { id: string }, patch: Partial<Lender>) => {
      Object.assign(find({ id })!, patch);
      return Promise.resolve({ affected: 1 });
    }),
    delete: jest.fn(({ id }: { id: string }) => {
      store.splice(store.indexOf(find({ id })!), 1);
      return Promise.resolve({ affected: 1 });
    }),
    createQueryBuilder: jest.fn(
      () => fakeQueryBuilder({ getManyAndCount: [store, store.length] }).qb,
    ),
    query: jest.fn(() =>
      Promise.resolve([{ id: BANK_ID, receipts: 2, kg: 2000 }]),
    ),
  });
  const banks = fakeRepo({
    findOneBy: jest.fn(({ code }: { code: number }) =>
      Promise.resolve(
        code === 35 ? { code, name: 'BANGLADESH KRISHI BANK' } : null,
      ),
    ),
  });
  const users = fakeRepo({
    findOneBy: jest.fn(({ id }: { id: string }) =>
      Promise.resolve(people.find((p) => p.id === id) ?? null),
    ),
    createQueryBuilder: jest.fn(
      () => fakeQueryBuilder({ getMany: people.filter((p) => p.lenderId) }).qb,
    ),
  });
  const chain = fakeTx();
  const applier = { apply: jest.fn(() => Promise.resolve()) };
  const names = {
    names: jest.fn((ids: string[]) =>
      Promise.resolve(new Map(ids.map((i) => [i, `Name ${i.slice(0, 4)}`]))),
    ),
  };
  const service = new LendersService(
    lenders as never,
    banks as never,
    users as never,
    chain.tx as never,
    applier as never,
    names as never,
  );
  return { service, store, lenders, chain, applier };
}

describe('LendersService', () => {
  describe('adding a partner bank', () => {
    it('takes the name from the bank list and sends its fingerprint to LoanBook', async () => {
      const w = setup();
      const added = await w.service.add(SUPER, {
        bankCode: 35,
        nameBn: 'বাংলাদেশ কৃষি ব্যাংক',
      });
      expect(added).toMatchObject({
        kind: LenderKind.BANK,
        bankCode: 35,
        name: 'BANGLADESH KRISHI BANK',
        nameBn: 'বাংলাদেশ কৃষি ব্যাংক',
        active: true,
        onLedger: false,
        staff: [],
      });
      const [call] = w.chain.sent;
      expect(call).toMatchObject({
        signer: 0,
        contract: 'LoanBook',
        method: 'addLender',
      });
      expect(call.args).toEqual([
        uuidToBytes32(added.id),
        lenderFingerprint(w.store[1]),
      ]);
    });

    it('refuses a bank not on the list, or one already a lender', async () => {
      const w = setup([WEGRO, bankRow()]);
      await expect(
        w.service.add(SUPER, { bankCode: 999, nameBn: 'কিছু' }),
      ).rejects.toMatchObject({ response: { code: 'LENDER_BANK_UNKNOWN' } });
      await expect(
        w.service.add(SUPER, { bankCode: 35, nameBn: 'কিছু' }),
      ).rejects.toMatchObject({ response: { code: 'LENDER_BANK_TAKEN' } });
      expect(w.chain.sent).toEqual([]);
    });

    it('says the bank is taken when another add wins the race', async () => {
      const w = setup();
      w.lenders.insert.mockRejectedValueOnce(uniqueViolation());
      await expect(
        w.service.add(SUPER, { bankCode: 35, nameBn: 'কৃষি' }),
      ).rejects.toMatchObject({ response: { code: 'LENDER_BANK_TAKEN' } });
      w.lenders.insert.mockRejectedValueOnce(new Error('db down'));
      await expect(
        w.service.add(SUPER, { bankCode: 35, nameBn: 'কৃষি' }),
      ).rejects.toThrow('db down');
    });

    it('takes the bank back off when the ledger refuses, and keeps it when the node only failed', async () => {
      const w = setup();
      w.chain.fail(revert('LenderExists'));
      await expect(
        w.service.add(SUPER, { bankCode: 35, nameBn: 'কৃষি' }),
      ).rejects.toThrow();
      expect(w.store).toEqual([WEGRO]);
      w.chain.fail(new Error('timeout'));
      await expect(
        w.service.add(SUPER, { bankCode: 35, nameBn: 'কৃষি' }),
      ).rejects.toThrow('timeout');
      expect(w.store).toHaveLength(2);
    });

    it('adds the demo bank once, then finds it', async () => {
      const w = setup();
      const first = await w.service.ensureBank(SUPER, 35, 'কৃষি');
      const again = await w.service.ensureBank(SUPER, 35, 'কৃষি');
      expect(again).toBe(first);
      expect(w.chain.methods()).toEqual(['addLender']);
    });
  });

  describe('changing a partner bank', () => {
    it('renames it in Bengali with a new fingerprint, doing nothing when unchanged', async () => {
      const w = setup([WEGRO, bankRow()]);
      const same = await w.service.rename(
        SUPER,
        BANK_ID,
        'বাংলাদেশ কৃষি ব্যাংক',
      );
      expect(same.nameBn).toBe('বাংলাদেশ কৃষি ব্যাংক');
      expect(w.chain.sent).toEqual([]);
      const renamed = await w.service.rename(SUPER, BANK_ID, 'কৃষি ব্যাংক');
      expect(renamed.nameBn).toBe('কৃষি ব্যাংক');
      expect(w.chain.sent[0]).toMatchObject({
        method: 'updateLender',
        args: [uuidToBytes32(BANK_ID), w.store[1].detailsHash],
      });
    });

    it('puts the old name back when the ledger refuses the rename', async () => {
      const w = setup([WEGRO, bankRow()]);
      const before = { ...w.store[1] };
      w.chain.fail(revert('LenderUnchanged'));
      await expect(
        w.service.rename(SUPER, BANK_ID, 'কৃষি ব্যাংক'),
      ).rejects.toThrow();
      expect(w.store[1]).toEqual(before);
      w.chain.fail(new Error('timeout'));
      await expect(
        w.service.rename(SUPER, BANK_ID, 'কৃষি ব্যাংক'),
      ).rejects.toThrow('timeout');
      expect(w.store[1].nameBn).toBe('কৃষি ব্যাংক');
    });

    it('takes it off new loans and back on, sending only real changes', async () => {
      const w = setup([WEGRO, bankRow()]);
      await w.service.setActive(SUPER, BANK_ID, true);
      expect(w.chain.sent).toEqual([]);
      await w.service.setActive(SUPER, BANK_ID, false);
      expect(w.chain.sent[0]).toMatchObject({
        method: 'setLenderActive',
        args: [uuidToBytes32(BANK_ID), false],
      });
    });

    it('never changes WeGro, and 404s an unknown lender', async () => {
      const w = setup();
      await expect(
        w.service.setActive(SUPER, WEGRO_LENDER_ID, false),
      ).rejects.toMatchObject({ response: { code: 'LENDER_NOT_A_BANK' } });
      await expect(w.service.rename(SUPER, BANK_ID, 'x')).rejects.toMatchObject(
        { response: { code: 'LENDER_NOT_FOUND' } },
      );
    });
  });

  describe('staff', () => {
    it('places a lender’s staff member at a bank', async () => {
      const w = setup(
        [WEGRO, bankRow()],
        [{ id: STAFF_ID, role: Role.LENDER, lenderId: null }],
      );
      await w.service.placeStaff(SUPER, BANK_ID, STAFF_ID);
      expect(w.chain.sent[0]).toMatchObject({
        method: 'placeStaff',
        args: [uuidToBytes32(STAFF_ID), uuidToBytes32(BANK_ID)],
      });
    });

    it('places only lender staff, and only once', async () => {
      const w = setup(
        [WEGRO, bankRow()],
        [
          { id: STAFF_ID, role: Role.LENDER, lenderId: BANK_ID },
          { id: 'seller', role: Role.SELLER, lenderId: null },
        ],
      );
      await expect(
        w.service.placeStaff(SUPER, BANK_ID, 'seller'),
      ).rejects.toMatchObject({ response: { code: 'LENDER_STAFF_ONLY' } });
      await expect(
        w.service.placeStaff(SUPER, BANK_ID, 'nobody'),
      ).rejects.toMatchObject({ response: { code: 'LENDER_STAFF_ONLY' } });
      await expect(
        w.service.placeStaff(SUPER, BANK_ID, STAFF_ID),
      ).rejects.toMatchObject({ response: { code: 'LENDER_STAFF_PLACED' } });
      expect(w.chain.sent).toEqual([]);
    });
  });

  describe('reading', () => {
    const people = [{ id: STAFF_ID, role: Role.LENDER, lenderId: BANK_ID }];
    const staffMember = actor(Role.LENDER, { id: STAFF_ID });

    it('lists WeGro and the banks with their staff and the crop they hold', async () => {
      const w = setup([WEGRO, bankRow()], people);
      const page = await w.service.list({
        q: 'krishi',
        page: 1,
        limit: 20,
        skip: 0,
      } as never);
      expect(page.meta.total).toBe(2);
      expect(page.items[0]).toMatchObject({
        id: WEGRO_LENDER_ID,
        holdings: { receipts: 0, kg: 0 },
        staff: [],
      });
      expect(page.items[1]).toMatchObject({
        id: BANK_ID,
        holdings: { receipts: 2, kg: 2000 },
        staff: [{ id: STAFF_ID, fullName: 'Name 1b2c' }],
      });
    });

    it('shows an empty list without asking for staff', async () => {
      const w = setup([]);
      const page = await w.service.list({
        page: 1,
        limit: 20,
        skip: 0,
      } as never);
      expect(page.items).toEqual([]);
      expect(w.lenders.query).not.toHaveBeenCalled();
    });

    it('shows a lender to the office and to its own staff only', async () => {
      const w = setup([WEGRO, bankRow()], people);
      await expect(
        w.service.one(actor(Role.AUDITOR), BANK_ID),
      ).resolves.toMatchObject({ id: BANK_ID });
      await expect(w.service.one(staffMember, BANK_ID)).resolves.toMatchObject({
        id: BANK_ID,
      });
      await expect(
        w.service.one(staffMember, WEGRO_LENDER_ID),
      ).rejects.toMatchObject({ response: { code: 'LENDER_NOT_FOUND' } });
      await expect(
        w.service.one(actor(Role.SELLER), BANK_ID),
      ).rejects.toMatchObject({ response: { code: 'LENDER_NOT_FOUND' } });
      await expect(
        w.service.one(actor(Role.ADMIN), 'gone'),
      ).rejects.toMatchObject({ response: { code: 'LENDER_NOT_FOUND' } });
    });

    it('gives a staff member their own bank, or 404 before they are placed', async () => {
      const w = setup([WEGRO, bankRow()], people);
      await expect(w.service.mine(staffMember)).resolves.toMatchObject({
        id: BANK_ID,
      });
      await expect(
        w.service.mine(actor(Role.LENDER, { id: 'unplaced' })),
      ).rejects.toMatchObject({ response: { code: 'LENDER_NOT_FOUND' } });
    });
  });

  it('expects WeGro’s fixed fingerprint and a bank’s own', () => {
    expect(lenderHash(WEGRO)).toBe(keccakText('WeGro'));
    const bank = bankRow();
    expect(lenderHash(bank)).toBe(lenderFingerprint(bank));
  });
});
