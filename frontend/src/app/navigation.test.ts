import { describe, expect, it } from 'vitest';
import type { SessionState } from '@/store/session-slice';
import {
  access,
  actsAs,
  allRoles,
  AREAS,
  type Area,
  currentPage,
  hasOfficeDashboard,
  holdsRole,
  homeOf,
  landingFor,
  mayOpen,
  NAV,
  navFor,
  onPage,
  type Role,
} from './navigation';

const user = (role: Role, status: 'verified' | 'pending' = 'verified') => ({
  id: 'u1',
  role,
  status,
  language: null,
});

const session = (
  over: Partial<SessionState> & { user?: SessionState['user'] } = {},
): SessionState => ({
  status: 'signedIn',
  accessToken: 't',
  user: user('admin'),
  mustChangePassword: false,
  endReason: null,
  ...over,
});

describe('navigation', () => {
  it('gives every role a menu whose first page is its home', () => {
    const homes = Object.fromEntries(
      (Object.keys(NAV) as Role[]).map((role) => [role, homeOf(user(role))]),
    );
    expect(homes).toEqual({
      super_admin: '/dashboard',
      admin: '/dashboard',
      accounts: '/dashboard',
      auditor: '/dashboard',
      // Everyone lands on their own dashboard.
      warehouse: '/dashboard',
      inspector: '/dashboard',
      buyer: '/dashboard',
      seller: '/dashboard',
      lender: '/dashboard',
      operations: '/dashboard',
      crm: '/dashboard',
      output: '/dashboard',
    });
    for (const role of Object.keys(NAV) as Role[]) {
      expect(hasOfficeDashboard(role)).toBe(
        [
          'super_admin',
          'admin',
          'accounts',
          'auditor',
          'operations',
          'crm',
          'output',
        ].includes(role),
      );
    }
  });

  it('follows the agreed map, with each role’s own words', () => {
    const labels = (role: Role) => NAV[role].map((n) => n.label);
    expect(labels('seller')).toEqual([
      'dashboard',
      'exchange',
      'myReceipts',
      'myLoans',
      'catalog',
    ]);
    expect(labels('warehouse')).toEqual(['dashboard', 'receipts', 'catalog']);
    expect(labels('inspector')).toEqual(['dashboard', 'receipts', 'catalog']);
    expect(NAV.inspector[1]!.pages!.map((page) => page.label)).toEqual([
      'qualityChecks',
      'allReceipts',
      'lotRegister',
      'mySites',
    ]);
    // A seller sees the QCs for their crop; a buyer brings none.
    const warehousePages = (role: Role) =>
      NAV[role]
        .find((n) => n.area === 'warehouse')
        ?.pages?.map((page) => page.label);
    expect(warehousePages('seller')).toEqual([
      'allReceipts',
      'myQualityChecks',
      'myCollections',
    ]);
    expect(warehousePages('buyer')).toEqual(['allReceipts', 'myCollections']);
    expect(labels('buyer')).toEqual([
      'dashboard',
      'exchange',
      'myReceipts',
      'catalog',
    ]);
    expect(labels('auditor')).toContain('audit');
    // Accounts and the super admin keep WeGro's payment accounts in
    // Payments; Accounts starts there. No one else has it.
    expect(labels('super_admin')).toContain('payments');
    expect(labels('accounts').slice(0, 2)).toEqual(['dashboard', 'payments']);
    for (const role of ['admin', 'auditor', 'warehouse', 'buyer'] as const) {
      expect(labels(role)).not.toContain('payments');
    }
    // Traders see their own orders and trades; the office sees everyone's.
    const exchange = (role: Role) =>
      NAV[role]
        .find((n) => n.area === 'exchange')
        ?.pages?.map((page) => page.label);
    for (const role of ['buyer', 'seller'] as const) {
      expect(exchange(role)).toEqual(['markets', 'myOrders', 'myTrades']);
    }
    for (const role of [
      'super_admin',
      'admin',
      'accounts',
      'auditor',
    ] as const) {
      expect(exchange(role)).toEqual(['markets', 'orders', 'trades']);
    }
    for (const role of ['warehouse', 'inspector'] as const) {
      expect(exchange(role)).toBeUndefined();
    }
    expect(labels('accounts')).not.toContain('people');
    // A lender's staff see their bank's loans, its sell orders and trades,
    // the crop it holds and their bank.
    expect(labels('lender')).toEqual([
      'dashboard',
      'loans',
      'exchange',
      'bankCrop',
      'myBank',
    ]);
    // Operations and CRM: their queues and WeGro's loan applications.
    expect(labels('operations')).toEqual(['dashboard', 'loans']);
    expect(labels('crm')).toEqual(['dashboard', 'loans']);
    // Output: Loan Settlements, the receipts behind them and the markets.
    expect(labels('output')).toEqual([
      'dashboard',
      'loans',
      'warehouse',
      'exchange',
    ]);
    expect(mayOpen(user('output'), '/loans/settlements')).toBe(true);
    expect(mayOpen(user('output'), '/loans')).toBe(false);
    expect(mayOpen(user('output'), `/warehouse/receipts/x`)).toBe(true);
    expect(mayOpen(user('accounts'), '/payments/settlement-payouts')).toBe(
      true,
    );
    // Loans: a seller's own; every one for the office; never a buyer's.
    for (const role of [
      'super_admin',
      'admin',
      'accounts',
      'auditor',
    ] as const) {
      expect(labels(role)).toContain('loans');
    }
    for (const role of ['buyer', 'warehouse', 'inspector'] as const) {
      expect(NAV[role].some((n) => n.area === 'loans')).toBe(false);
    }
    // The lenders are with the people, for the office and the auditors.
    const people = (role: Role) =>
      NAV[role].find((n) => n.area === 'people')?.pages?.map((page) => page.to);
    for (const role of ['super_admin', 'admin', 'auditor'] as const) {
      expect(people(role)).toContain('/people/lenders');
    }
    expect(people('auditor')).toEqual(['/people', '/people/lenders']);
  });

  it('opens only the start of a section of one page', () => {
    const bank = NAV.lender.find((n) => n.area === 'bank')!;
    expect(onPage(bank, 'bank', '/people/lenders')).toBe(false);
    expect(
      onPage({ area: 'people', label: 'people' }, 'people', '/people'),
    ).toBe(true);
  });

  it('lists each area once per role, and uses every area somewhere', () => {
    for (const items of Object.values(NAV)) {
      const areas = items.map((n) => n.area);
      expect(new Set(areas).size).toBe(areas.length);
    }
    const used = new Set<Area>([
      ...Object.values(NAV).flatMap((items) => items.map((n) => n.area)),
      'status',
    ]);
    expect([...used].sort()).toEqual((Object.keys(AREAS) as Area[]).sort());
  });

  it('shows someone not yet verified only where their registration stands', () => {
    const pending = user('seller', 'pending');
    expect(navFor(pending).map((n) => n.area)).toEqual(['status']);
    expect(homeOf(pending)).toBe('/status');
    expect(access(session({ user: pending }), 'warehouse')).toBe('no-access');
    expect(access(session({ user: pending }), 'status')).toBe('ok');
  });
});

describe('access', () => {
  it('sends the signed-out to sign in, whatever the page', () => {
    expect(access(session({ status: 'signedOut', user: null }))).toBe(
      'sign-in',
    );
    expect(
      access(session({ status: 'unknown', user: null }), 'warehouse'),
    ).toBe('sign-in');
  });

  it('holds a temporary password to its change, even for pages of the role', () => {
    expect(access(session({ mustChangePassword: true }), 'dashboard')).toBe(
      'change-password',
    );
  });

  it('treats an offline session like a signed-in one', () => {
    expect(
      access(session({ status: 'offline', accessToken: null }), 'payments'),
    ).toBe('no-access');
    const operator = session({
      status: 'offline',
      accessToken: null,
      user: user('warehouse'),
    });
    expect(access(operator, 'warehouse')).toBe('ok');
  });

  it('opens a role’s own areas and pages for everyone, and nothing else', () => {
    const buyer = session({ user: user('buyer') });
    expect(access(buyer, 'payments')).toBe('no-access');
    expect(access(buyer, 'exchange', '/exchange/orders')).toBe('ok');
    expect(access(buyer, undefined)).toBe('ok');
    expect(access(buyer, 'dashboard')).toBe('ok');
    expect(access(buyer, 'people')).toBe('no-access');
    expect(access(buyer, 'catalog')).toBe('ok');
    expect(access(buyer, 'catalog', '/catalog/produce')).toBe('ok');
    expect(access(buyer, 'catalog', '/catalog/units')).toBe('no-access');
  });

  it('shows each role the catalog lists its work uses', () => {
    const lists = (role: Role) =>
      NAV[role].find((n) => n.area === 'catalog')?.pages?.map((p) => p.label);
    for (const role of ['super_admin', 'admin', 'auditor'] as const) {
      expect(lists(role)).toEqual(['units', 'produce', 'products']);
    }
    for (const role of ['seller', 'buyer', 'warehouse', 'accounts'] as const) {
      expect(lists(role)).toEqual(['produce', 'products']);
    }
  });
});

describe('after signing in', () => {
  it('returns to the page asked for, if this person may open it', () => {
    const operator = user('warehouse');
    expect(landingFor(operator, '/warehouse?tab=issued')).toBe(
      '/warehouse?tab=issued',
    );
    expect(landingFor(operator, '/warehouse/receipts/0x1')).toBe(
      '/warehouse/receipts/0x1',
    );
    expect(landingFor(operator, '/account')).toBe('/account');
    expect(landingFor(operator, undefined)).toBe('/dashboard');
  });

  it('goes home instead of to another role’s page', () => {
    const buyer = user('buyer');
    expect(landingFor(buyer, '/people')).toBe('/dashboard');
    // A prefix of an area's path is not that area.
    expect(landingFor(buyer, '/peoplex')).toBe('/peoplex');
    expect(landingFor(user('seller', 'pending'), '/warehouse')).toBe('/status');
  });

  it('opens a section page only for roles that have it', () => {
    const operator = session({ user: user('warehouse') });
    expect(access(operator, 'warehouse', '/warehouse/sites')).toBe('ok');
    // The lot register: warehouse staff and the office, never holders.
    expect(access(operator, 'warehouse', '/warehouse/lots')).toBe('ok');
    const inspector = session({ user: user('inspector') });
    expect(access(inspector, 'warehouse', '/warehouse/lots')).toBe('ok');
    expect(access(session(), 'warehouse', '/warehouse/lots')).toBe('ok');
    const seller = session({ user: user('seller') });
    expect(access(seller, 'warehouse', '/warehouse/sites')).toBe('no-access');
    expect(access(seller, 'warehouse', '/warehouse/lots')).toBe('no-access');
    expect(access(session(), 'people', '/people/changes')).toBe('ok');
    const auditor = session({ user: user('auditor') });
    expect(access(auditor, 'people')).toBe('ok');
    expect(access(auditor, 'people', '/people/new')).toBe('no-access');
  });

  it('finds the section page you are on, a person counting as the list', () => {
    const pages = NAV.admin.find((n) => n.area === 'people')!.pages!;
    const at = (path: string) => currentPage(pages, path)?.label;
    expect(at('/people')).toBe('allPeople');
    expect(at('/people/0b6c2a50-1111-4111-8111-111111111111')).toBe(
      'allPeople',
    );
    expect(at('/people/new')).toBe('registerPerson');
    expect(at('/people/changes/abc')).toBe('detailChanges');
  });
});

describe('the super admin', () => {
  it('has every page any office role has, now and as pages are added', () => {
    const pages = (r: Role) =>
      NAV[r].flatMap((n) => [n.area, ...(n.pages ?? []).map((p) => p.to)]);
    const own = new Set(pages('super_admin'));
    for (const r of ['admin', 'accounts', 'auditor'] as const) {
      expect(pages(r).filter((x) => !own.has(x))).toEqual([]);
    }
  });

  it('acts as every office role, never as people outside the office', () => {
    for (const r of ['admin', 'accounts', 'auditor'] as const) {
      expect(actsAs('super_admin', r)).toBe(true);
      expect(actsAs(r, r)).toBe(true);
    }
    for (const r of ['buyer', 'seller', 'warehouse'] as const) {
      expect(actsAs('super_admin', r)).toBe(false);
    }
    expect(actsAs('admin', 'accounts')).toBe(false);
  });
});

describe('market surveillance', () => {
  const pages = (r: Role) =>
    NAV[r].find((n) => n.area === 'surveillance')?.pages?.map((p) => p.to);

  it('shows auditors the alerts and the rules, admins only the rules', () => {
    expect(pages('auditor')).toEqual(['/surveillance', '/surveillance/rules']);
    expect(pages('super_admin')).toEqual([
      '/surveillance',
      '/surveillance/rules',
    ]);
    expect(pages('admin')).toEqual(['/surveillance/rules']);
    for (const r of [
      'accounts',
      'buyer',
      'seller',
      'warehouse',
      'inspector',
      'lender',
    ] as const) {
      expect(pages(r)).toBeUndefined();
    }
  });

  it('opens the alerts, and each alert (whose route names that page), only for those who see them', () => {
    const as = (r: Role) => session({ user: user(r) });
    expect(access(as('auditor'), 'surveillance', '/surveillance')).toBe('ok');
    expect(access(as('super_admin'), 'surveillance', '/surveillance')).toBe(
      'ok',
    );
    expect(access(as('admin'), 'surveillance', '/surveillance')).toBe(
      'no-access',
    );
    expect(access(as('admin'), 'surveillance', '/surveillance/rules')).toBe(
      'ok',
    );
    // A one-page section opens at its start, and nowhere else.
    expect(access(as('auditor'), 'people', '/people')).toBe('ok');
    expect(access(as('auditor'), 'people', '/people/pending')).toBe(
      'no-access',
    );
    expect(mayOpen(user('admin'), '/surveillance')).toBe(false);
    expect(mayOpen(user('admin'), '/surveillance/rules')).toBe(true);
    expect(mayOpen(user('accounts'), '/surveillance/rules')).toBe(false);
  });
});

describe('which links lead somewhere', () => {
  it('opens a section without pages only at its start', () => {
    // A seller's warehouse is one page; an operator's has the sites too.
    expect(mayOpen(user('seller'), '/warehouse')).toBe(true);
    expect(mayOpen(user('seller'), '/warehouse/receipts/0x1')).toBe(true);
    expect(mayOpen(user('seller'), '/warehouse/sites')).toBe(false);
    expect(mayOpen(user('warehouse'), '/warehouse/sites')).toBe(true);
    // Collections: the holder, the site and the office; not Accounts' list.
    expect(mayOpen(user('seller'), '/warehouse/collections')).toBe(true);
    expect(mayOpen(user('warehouse'), '/warehouse/collections')).toBe(true);
    expect(mayOpen(user('auditor'), '/warehouse/collections')).toBe(true);
    expect(mayOpen(user('accounts'), '/warehouse/collections')).toBe(false);
    expect(mayOpen(user('inspector'), '/warehouse/collections')).toBe(false);
    // A one-page section opens only its own page.
    expect(mayOpen(user('auditor'), '/people')).toBe(true);
    expect(mayOpen(user('auditor'), '/people/pending')).toBe(false);
    // Accounts keep WeGro's payment accounts; admins do not.
    expect(mayOpen(user('accounts'), '/payments/accounts')).toBe(true);
    expect(mayOpen(user('super_admin'), '/payments/accounts')).toBe(true);
    expect(mayOpen(user('admin'), '/payments/accounts')).toBe(false);
    expect(mayOpen(user('buyer'), '/payments/accounts')).toBe(false);
    // Buyers' payments are checked by Accounts (and the super admin).
    expect(mayOpen(user('accounts'), '/payments/buyer-payments')).toBe(true);
    expect(mayOpen(user('super_admin'), '/payments/buyer-payments')).toBe(true);
    expect(mayOpen(user('admin'), '/payments/buyer-payments')).toBe(false);
    expect(mayOpen(user('buyer'), '/payments/buyer-payments')).toBe(false);
    // Sellers are paid out by Accounts (and the super admin).
    expect(mayOpen(user('accounts'), '/payments/seller-payouts')).toBe(true);
    expect(mayOpen(user('super_admin'), '/payments/seller-payouts')).toBe(true);
    expect(mayOpen(user('admin'), '/payments/seller-payouts')).toBe(false);
    expect(mayOpen(user('seller'), '/payments/seller-payouts')).toBe(false);
    expect(mayOpen(user('buyer'), '/people')).toBe(false);
    expect(mayOpen(user('buyer'), '/nowhere')).toBe(false);
  });
});

describe('someone with several roles', () => {
  const person = (
    role: 'buyer' | 'seller',
    extraRoles: Array<'buyer' | 'seller'>,
    status: 'verified' | 'pending' = 'verified',
  ) => ({ id: 'me', role, extraRoles, status, language: 'en' as const });
  const areas = (user: ReturnType<typeof person>) =>
    navFor(user).map((n) => n.area);
  const pages = (user: ReturnType<typeof person>, area: string) =>
    navFor(user)
      .find((n) => n.area === area)
      ?.pages?.map((p) => p.to) ?? [];
  const signedIn = (who: ReturnType<typeof person>) => session({ user: who });

  it('gets all the sections of all their roles, each once, the catalog last', () => {
    const both = person('buyer', ['seller']);
    expect(areas(both)).toEqual([
      'dashboard',
      'exchange',
      'warehouse',
      'loans',
      'catalog',
    ]);
    expect(new Set(areas(both)).size).toBe(areas(both).length);
  });

  it('gives the office Loan Settlements under Loans, not sellers or lenders', () => {
    const loans = (role: Role) =>
      navFor(user(role))
        .find((n) => n.area === 'loans')
        ?.pages?.map((p) => p.to) ?? [];
    for (const role of ['super_admin', 'admin', 'accounts', 'auditor'] as const)
      expect(loans(role)).toEqual(['/loans', '/loans/settlements']);
    expect(loans('seller')).toEqual([]);
    expect(loans('lender')).toEqual([]);
  });

  it('gets every page of a section they share, each once', () => {
    const both = person('buyer', ['seller']);
    expect(pages(both, 'exchange')).toEqual([
      '/exchange',
      '/exchange/orders',
      '/exchange/trades',
    ]);
    expect(pages(both, 'catalog')).toEqual([
      '/catalog/produce',
      '/catalog/products',
    ]);
  });

  it('gets the same menu whichever way round they chose', () => {
    expect(navFor(person('buyer', ['seller']))).toBe(
      navFor(person('seller', ['buyer'])),
    );
  });

  it('lands on a section of theirs', () => {
    expect(homeOf(person('buyer', ['seller']))).toBe('/dashboard');
    expect(homeOf(person('seller', ['buyer']))).toBe('/dashboard');
  });

  it('opens what each role opens, and nothing else', () => {
    const both = signedIn(person('buyer', ['seller']));
    expect(access(both, 'exchange', '/exchange/orders')).toBe('ok');
    expect(access(both, 'dashboard')).toBe('ok');
    expect(access(both, 'payments', '/payments/accounts')).toBe('no-access');
    expect(access(both, 'catalog', '/catalog/produce')).toBe('ok');
    expect(access(both, 'warehouse')).toBe('ok');
    expect(access(both, 'people')).toBe('no-access');
  });

  it('waits like anyone until verified', () => {
    expect(areas(person('buyer', ['seller'], 'pending'))).toEqual(['status']);
  });

  it('leaves someone with one role as they were', () => {
    expect(navFor(person('buyer', []))).toBe(NAV.buyer);
  });

  it('knows which roles someone holds', () => {
    const both = person('buyer', ['seller']);
    expect(holdsRole(both, 'buyer')).toBe(true);
    expect(holdsRole(both, 'seller')).toBe(true);
    expect(holdsRole(both, 'warehouse')).toBe(false);
    expect(holdsRole({ role: 'buyer' }, 'seller')).toBe(false);
    expect(allRoles(both)).toEqual(['buyer', 'seller']);
    expect(allRoles({ role: 'buyer' })).toEqual(['buyer']);
  });
});
