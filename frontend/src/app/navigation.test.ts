import { describe, expect, it } from 'vitest';
import type { SessionState } from '@/store/session-slice';
import {
  access,
  actsAs,
  allRoles,
  AREAS,
  type Area,
  currentPage,
  holdsRole,
  homeOf,
  landingFor,
  mayOpen,
  NAV,
  navFor,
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
      operations: '/dashboard',
      accounts: '/dashboard',
      auditor: '/dashboard',
      field_officer: '/people',
      farmer: '/warehouse',
      // Roles the exchange has no work for yet (TODO item 12).
      investor: '/catalog/produce',
      supplier: '/catalog/produce',
      warehouse: '/warehouse',
      buyer: '/marketplace',
      bank: '/catalog/produce',
      insurer: '/catalog/produce',
      seller: '/marketplace/mine',
    });
  });

  it('follows the agreed map, with each role’s own words', () => {
    const labels = (role: Role) => NAV[role].map((n) => n.label);
    expect(labels('field_officer')).toEqual([
      'farmers',
      'warehouse',
      'marketplace',
      'catalog',
    ]);
    expect(labels('farmer')).toEqual(['warehouse', 'marketplace', 'catalog']);
    expect(labels('investor')).toEqual(['catalog']);
    expect(labels('buyer')).toEqual([
      'marketplace',
      'offers',
      'requests',
      'receipts',
      'catalog',
    ]);
    expect(labels('auditor')).toContain('audit');
    expect(labels('operations')).not.toContain('people');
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
    const pending = user('farmer', 'pending');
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
      access(session({ status: 'offline', accessToken: null }), 'offers'),
    ).toBe('no-access');
    const officer = session({
      status: 'offline',
      accessToken: null,
      user: user('field_officer'),
    });
    expect(access(officer, 'warehouse')).toBe('ok');
  });

  it('opens a role’s own areas and pages for everyone, and nothing else', () => {
    const buyer = session({ user: user('buyer') });
    expect(access(buyer, 'offers')).toBe('ok');
    expect(access(buyer, undefined)).toBe('ok');
    expect(access(buyer, 'dashboard')).toBe('no-access');
    expect(access(buyer, 'catalog')).toBe('ok');
    expect(access(buyer, 'catalog', '/catalog/produce')).toBe('ok');
    expect(access(buyer, 'catalog', '/catalog/units')).toBe('no-access');
  });

  it('shows each role the catalog lists its work uses', () => {
    const lists = (role: Role) =>
      NAV[role].find((n) => n.area === 'catalog')?.pages?.map((p) => p.label);
    for (const role of [
      'super_admin',
      'admin',
      'operations',
      'auditor',
    ] as const) {
      expect(lists(role)).toEqual(['units', 'produce']);
    }
    for (const role of [
      'farmer',
      'field_officer',
      'investor',
      'buyer',
      'warehouse',
      'accounts',
      'supplier',
      'bank',
      'insurer',
    ] as const) {
      expect(lists(role)).toEqual(['produce']);
    }
  });
});

describe('after signing in', () => {
  it('returns to the page asked for, if this person may open it', () => {
    const officer = user('field_officer');
    expect(landingFor(officer, '/marketplace?tab=warehouse')).toBe(
      '/marketplace?tab=warehouse',
    );
    expect(landingFor(officer, '/warehouse/receipts/0x1')).toBe(
      '/warehouse/receipts/0x1',
    );
    expect(landingFor(officer, '/account')).toBe('/account');
    expect(landingFor(officer, undefined)).toBe('/people');
  });

  it('goes home instead of to another role’s page', () => {
    const buyer = user('buyer');
    expect(landingFor(buyer, '/people')).toBe('/marketplace');
    // A prefix of an area's path is not that area.
    expect(landingFor(buyer, '/peoplex')).toBe('/peoplex');
    expect(landingFor(user('farmer', 'pending'), '/warehouse')).toBe('/status');
  });

  it('opens a section page only for roles that have it', () => {
    const officer = session({ user: user('field_officer') });
    expect(access(officer, 'people', '/people/new')).toBe('ok');
    expect(access(officer, 'people', '/people/changes')).toBe('no-access');
    expect(access(officer, 'people', '/people/pending')).toBe('no-access');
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
    for (const r of ['admin', 'operations', 'accounts', 'auditor'] as const) {
      expect(pages(r).filter((x) => !own.has(x))).toEqual([]);
    }
  });

  it('acts as every office role, never as people outside the office', () => {
    for (const r of ['admin', 'operations', 'accounts', 'auditor'] as const) {
      expect(actsAs('super_admin', r)).toBe(true);
      expect(actsAs(r, r)).toBe(true);
    }
    for (const r of [
      'supplier',
      'buyer',
      'farmer',
      'investor',
      'warehouse',
      'field_officer',
      'bank',
      'insurer',
    ] as const) {
      expect(actsAs('super_admin', r)).toBe(false);
    }
    expect(actsAs('admin', 'accounts')).toBe(false);
  });
});

describe('which links lead somewhere', () => {
  it('opens a section without pages only at its start', () => {
    // A farmer's warehouse is one page; an officer's has the sites too.
    expect(mayOpen(user('farmer'), '/warehouse')).toBe(true);
    expect(mayOpen(user('farmer'), '/warehouse/receipts/0x1')).toBe(true);
    expect(mayOpen(user('farmer'), '/warehouse/sites')).toBe(false);
    expect(mayOpen(user('field_officer'), '/warehouse/sites')).toBe(true);
    // Accounts keep WeGro's payment accounts; admins do not.
    expect(mayOpen(user('accounts'), '/marketplace/payment-accounts')).toBe(
      true,
    );
    expect(mayOpen(user('admin'), '/marketplace/payment-accounts')).toBe(false);
    expect(mayOpen(user('buyer'), '/people')).toBe(false);
    expect(mayOpen(user('buyer'), '/nowhere')).toBe(false);
  });
});

describe('someone with several roles', () => {
  const person = (
    role: 'investor' | 'buyer' | 'seller',
    extraRoles: Array<'investor' | 'buyer' | 'seller'>,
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
    const all = person('investor', ['buyer', 'seller']);
    expect(areas(all)).toEqual([
      'marketplace',
      'offers',
      'requests',
      'warehouse',
      'catalog',
    ]);
    expect(new Set(areas(all)).size).toBe(areas(all).length);
  });

  it('gets every page of a section they share, each once', () => {
    const both = person('buyer', ['seller']);
    expect(pages(both, 'marketplace')).toEqual([
      '/marketplace/mine',
      '/marketplace',
      '/marketplace/deals',
      '/marketplace/deliveries',
      '/marketplace/requests',
      '/marketplace/fees',
    ]);
    expect(pages(both, 'catalog')).toEqual(['/catalog/produce']);
  });

  it('gets the same menu whichever way round they chose', () => {
    expect(navFor(person('buyer', ['seller']))).toBe(
      navFor(person('seller', ['buyer'])),
    );
  });

  it('lands on a section of theirs', () => {
    expect(homeOf(person('investor', ['buyer', 'seller']))).toBe(
      '/marketplace/mine',
    );
    expect(homeOf(person('buyer', ['seller']))).toBe('/marketplace/mine');
  });

  it('opens what each role opens, and nothing else', () => {
    const both = signedIn(person('buyer', ['seller']));
    expect(access(both, 'offers')).toBe('ok');
    expect(access(both, 'marketplace', '/marketplace/mine')).toBe('ok');
    expect(access(both, 'dashboard')).toBe('no-access');
    expect(access(both, 'marketplace', '/marketplace/approvals')).toBe(
      'no-access',
    );
    const mixed = signedIn(person('investor', ['buyer']));
    expect(access(mixed, 'catalog', '/catalog/produce')).toBe('ok');
    expect(access(mixed, 'offers')).toBe('ok');
    expect(access(mixed, 'marketplace', '/marketplace/mine')).toBe('no-access');
    expect(access(mixed, 'people')).toBe('no-access');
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
    expect(holdsRole(both, 'investor')).toBe(false);
    expect(holdsRole({ role: 'buyer' }, 'seller')).toBe(false);
    expect(allRoles(both)).toEqual(['buyer', 'seller']);
    expect(allRoles({ role: 'buyer' })).toEqual(['buyer']);
  });
});
