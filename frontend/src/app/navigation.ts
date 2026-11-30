import {
  Activity,
  BookOpen,
  HandCoins,
  History,
  Hourglass,
  LayoutDashboard,
  type LucideIcon,
  Megaphone,
  Store,
  Users,
  Warehouse,
} from 'lucide-react';
import type { TFunction } from 'i18next';
import type { SessionUserDto } from '@/api/generated/auth';
import type { SessionState } from '@/store/session-slice';

export type Role = SessionUserDto['role'];

/** Those who run WeGro, the super admin among them (as on the ledger). */
const STAFF: ReadonlySet<Role> = new Set<Role>([
  'super_admin',
  'admin',
  'accounts',
  'operations',
  'field_officer',
  'auditor',
]);
export const isStaff = (role: Role) => STAFF.has(role);

/** Office roles: the super admin holds every one of their powers. */
const OFFICE_ROLES: ReadonlySet<Role> = new Set<Role>([
  'admin',
  'operations',
  'accounts',
  'auditor',
]);

/**
 * Whether someone with `role` may act as `as`: the role itself, or the
 * super admin for an office role (never for people outside the office).
 */
export const actsAs = (role: Role, as: Role): boolean =>
  role === as || (role === 'super_admin' && OFFICE_ROLES.has(as));

/** Someone's roles: most have one; those signing up may choose several. */
interface WithRoles {
  role: Role;
  extraRoles?: readonly Role[];
}

/** Whether someone holds `role`, among all they chose. */
export const holdsRole = (user: WithRoles, role: Role): boolean =>
  user.role === role || !!user.extraRoles?.includes(role);

/** Every role someone holds, the main one first. */
export const allRoles = (user: WithRoles): readonly Role[] => [
  user.role,
  ...(user.extraRoles ?? []),
];

/** Their roles in words, as shown beside their name. */
export const roleNames = (user: WithRoles, t: TFunction): string =>
  allRoles(user)
    .map((r) => t(`roles.${r}`))
    .join(', ');

/** Each area of the app: where it lives and its icon. */
export const AREAS = {
  dashboard: { to: '/dashboard', icon: LayoutDashboard },
  people: { to: '/people', icon: Users },
  warehouse: { to: '/warehouse', icon: Warehouse },
  marketplace: { to: '/marketplace', icon: Store },
  offers: { to: '/offers', icon: HandCoins },
  requests: { to: '/requests', icon: Megaphone },
  catalog: { to: '/catalog', icon: BookOpen },
  audit: { to: '/audit', icon: History },
  system: { to: '/system', icon: Activity },
  status: { to: '/status', icon: Hourglass },
} as const satisfies Record<string, { to: string; icon: LucideIcon }>;

export type Area = keyof typeof AREAS;

/** The words for each menu entry (nav.<label> in the translations). */
export type NavLabel =
  | 'dashboard'
  | 'people'
  | 'farmers'
  | 'warehouse'
  | 'receipts'
  | 'marketplace'
  | 'offers'
  | 'requests'
  | 'catalog'
  | 'audit'
  | 'system'
  | 'status';

/** A page inside a section with several (nav.sub.<label>). */
export type SubLabel =
  | 'allPeople'
  | 'myFarmers'
  | 'pendingPeople'
  | 'registerPerson'
  | 'registerFarmer'
  | 'detailChanges'
  | 'bankDetails'
  | 'units'
  | 'produce'
  | 'allReceipts'
  | 'sites'
  | 'mySite'
  | 'listings'
  | 'myListings'
  | 'listingApprovals'
  | 'deals'
  | 'deliveries'
  | 'dealPayments'
  | 'sellerPayouts'
  | 'buyerRequests'
  | 'platformFees'
  | 'paymentAccounts'
  | 'ledgerActivity'
  | 'ledgerChecks'
  | 'requestLog'
  | 'systemStatus'
  | 'scheduledJobs';

/** The pages of sections that have several, as their routes are named. */
export type SubPath =
  | '/people'
  | '/people/pending'
  | '/people/new'
  | '/people/changes'
  | '/people/bank-details'
  | '/catalog/units'
  | '/catalog/produce'
  | '/warehouse'
  | '/warehouse/sites'
  | '/marketplace'
  | '/marketplace/mine'
  | '/marketplace/approvals'
  | '/marketplace/deals'
  | '/marketplace/deliveries'
  | '/marketplace/payments'
  | '/marketplace/payouts'
  | '/marketplace/requests'
  | '/marketplace/fees'
  | '/marketplace/payment-accounts'
  | '/audit'
  | '/audit/checks'
  | '/audit/log'
  | '/system'
  | '/system/jobs';

export interface SubPage {
  to: SubPath;
  label: SubLabel;
}

export interface NavItem {
  area: Area;
  label: NavLabel;
  /**
   * A section's pages this role may open: a dropdown in the sidebar and
   * tabs on phones. Absent: the section is one page.
   */
  pages?: readonly SubPage[];
}

const item = (
  area: Area,
  label: NavLabel,
  pages?: readonly SubPage[],
): NavItem => (pages ? { area, label, pages } : { area, label });

const sub = (to: SubPath, label: SubLabel): SubPage => ({ to, label });

/** The catalog's lists, each role seeing those its work uses. */
const UNITS = sub('/catalog/units', 'units');
const PRODUCE = sub('/catalog/produce', 'produce');
const catalog = (...pages: SubPage[]) => item('catalog', 'catalog', pages);
const WHOLE_CATALOG = catalog(UNITS, PRODUCE);
/** Only the produce, for those who trade or store it. */
const PRODUCE_ONLY = catalog(PRODUCE);

const RECEIPTS = sub('/warehouse', 'allReceipts');
const WAREHOUSE = item('warehouse', 'warehouse', [
  RECEIPTS,
  sub('/warehouse/sites', 'sites'),
]);
/** The marketplace: each role sees the pages its part in a sale uses. */
const LISTINGS = sub('/marketplace', 'listings');
const MY_LISTINGS = sub('/marketplace/mine', 'myListings');
const APPROVALS = sub('/marketplace/approvals', 'listingApprovals');
const DEALS = sub('/marketplace/deals', 'deals');
const DELIVERIES = sub('/marketplace/deliveries', 'deliveries');
const DEAL_PAYMENTS = sub('/marketplace/payments', 'dealPayments');
const SELLER_PAYOUTS = sub('/marketplace/payouts', 'sellerPayouts');
const BUYER_REQUESTS = sub('/marketplace/requests', 'buyerRequests');
const FEES = sub('/marketplace/fees', 'platformFees');
/** WeGro's own accounts buyers pay into: kept by Accounts and the super admin. */
const PAYMENT_ACCOUNTS = sub(
  '/marketplace/payment-accounts',
  'paymentAccounts',
);
const marketplace = (...pages: SubPage[]) =>
  item('marketplace', 'marketplace', pages);
const WHOLE_MARKETPLACE = [
  LISTINGS,
  APPROVALS,
  DEALS,
  DEAL_PAYMENTS,
  DELIVERIES,
  SELLER_PAYOUTS,
  BUYER_REQUESTS,
  FEES,
];
const LEDGER_ACTIVITY = sub('/audit', 'ledgerActivity');
const LEDGER_CHECKS = sub('/audit/checks', 'ledgerChecks');
const REQUEST_LOG = sub('/audit/log', 'requestLog');
const SYSTEM = item('system', 'system', [
  sub('/system', 'systemStatus'),
  sub('/system/jobs', 'scheduledJobs'),
]);

const OFFICE: NavItem[] = [
  item('dashboard', 'dashboard'),
  item('people', 'people', [
    sub('/people', 'allPeople'),
    sub('/people/pending', 'pendingPeople'),
    sub('/people/new', 'registerPerson'),
    sub('/people/changes', 'detailChanges'),
    sub('/people/bank-details', 'bankDetails'),
  ]),
  WAREHOUSE,
  marketplace(...WHOLE_MARKETPLACE),
  WHOLE_CATALOG,
  item('audit', 'audit', [LEDGER_ACTIVITY, LEDGER_CHECKS]),
  SYSTEM,
];

/**
 * What each role sees, in order; the first is where they land after
 * signing in. Areas not listed are refused (the backend refuses the calls
 * behind them too, or they are not this role's work). Roles the exchange
 * has no work for yet (TODO item 12) keep only the produce list.
 */
export const NAV: Record<Role, readonly NavItem[]> = {
  // The super admin also keeps WeGro's payment accounts and reads the request log.
  super_admin: OFFICE.map((n) =>
    n.area === 'marketplace'
      ? marketplace(...WHOLE_MARKETPLACE, PAYMENT_ACCOUNTS)
      : n.area === 'audit'
        ? item('audit', 'audit', [LEDGER_ACTIVITY, LEDGER_CHECKS, REQUEST_LOG])
        : n,
  ),
  admin: OFFICE,
  operations: [
    item('dashboard', 'dashboard'),
    WHOLE_CATALOG,
    marketplace(LISTINGS, DEALS, DELIVERIES, BUYER_REQUESTS, FEES),
    WAREHOUSE,
    item('audit', 'audit', [LEDGER_ACTIVITY]),
  ],
  accounts: [
    item('dashboard', 'dashboard'),
    marketplace(
      LISTINGS,
      DEALS,
      DEAL_PAYMENTS,
      SELLER_PAYOUTS,
      BUYER_REQUESTS,
      FEES,
      PAYMENT_ACCOUNTS,
    ),
    WAREHOUSE,
    PRODUCE_ONLY,
    item('audit', 'audit', [LEDGER_ACTIVITY]),
  ],
  auditor: [
    item('dashboard', 'dashboard'),
    item('audit', 'audit', [LEDGER_ACTIVITY, LEDGER_CHECKS, REQUEST_LOG]),
    item('people', 'people'),
    WAREHOUSE,
    marketplace(...WHOLE_MARKETPLACE),
    WHOLE_CATALOG,
    SYSTEM,
  ],
  field_officer: [
    item('people', 'farmers', [
      sub('/people', 'myFarmers'),
      sub('/people/new', 'registerFarmer'),
    ]),
    WAREHOUSE,
    marketplace(LISTINGS, DEALS, DELIVERIES, BUYER_REQUESTS),
    PRODUCE_ONLY,
  ],
  farmer: [
    item('warehouse', 'warehouse'),
    marketplace(LISTINGS, DEALS),
    PRODUCE_ONLY,
  ],
  investor: [PRODUCE_ONLY],
  supplier: [PRODUCE_ONLY],
  warehouse: [
    item('warehouse', 'receipts', [
      RECEIPTS,
      sub('/warehouse/sites', 'mySite'),
    ]),
    marketplace(LISTINGS, DEALS, DELIVERIES),
    PRODUCE_ONLY,
  ],
  buyer: [
    marketplace(LISTINGS, FEES),
    item('offers', 'offers'),
    item('requests', 'requests'),
    item('warehouse', 'receipts'),
    PRODUCE_ONLY,
  ],
  // Outside sellers land on their own listings.
  seller: [
    marketplace(MY_LISTINGS, LISTINGS, DEALS, DELIVERIES, BUYER_REQUESTS, FEES),
    PRODUCE_ONLY,
  ],
  bank: [PRODUCE_ONLY],
  insurer: [PRODUCE_ONLY],
};

/** Someone not verified yet sees only where their registration stands. */
const PENDING: readonly NavItem[] = [item('status', 'status')];

type User = NonNullable<SessionState['user']>;

/** Whose menu comes first for someone with several: sellers land on their listings. */
const MERGE_ORDER: readonly Role[] = ['investor', 'seller', 'buyer'];
const merged = new Map<string, readonly NavItem[]>();

/**
 * The menus of several roles as one: each section once, with all the pages
 * any of the roles has, and the catalog last, as in every menu.
 */
function mergedNav(roles: readonly Role[]): readonly NavItem[] {
  const ordered = MERGE_ORDER.filter((r) => roles.includes(r));
  const key = ordered.join();
  const known = merged.get(key);
  if (known) return known;
  const sections = new Map<Area, NavItem>();
  for (const entry of ordered.flatMap((r) => NAV[r])) {
    const seen = sections.get(entry.area);
    const pages = [...(seen?.pages ?? []), ...(entry.pages ?? [])];
    const unique = [...new Map(pages.map((p) => [p.to, p])).values()];
    sections.set(
      entry.area,
      item(
        entry.area,
        seen?.label ?? entry.label,
        unique.length ? unique : undefined,
      ),
    );
  }
  const all = [...sections.values()];
  const nav = [
    ...all.filter((n) => n.area !== 'catalog'),
    ...all.filter((n) => n.area === 'catalog'),
  ];
  merged.set(key, nav);
  return nav;
}

export function navFor(user: User): readonly NavItem[] {
  if (user.status !== 'verified') return PENDING;
  return user.extraRoles?.length ? mergedNav(allRoles(user)) : NAV[user.role];
}

/** Where someone lands after signing in: their first section's first page. */
export function homeOf(user: User): (typeof AREAS)[Area]['to'] | SubPath {
  const [first] = navFor(user);
  return first?.pages?.[0]?.to ?? AREAS[first?.area ?? 'status'].to;
}

export type Access = 'ok' | 'sign-in' | 'change-password' | 'no-access';

/**
 * Whether the session may open a page of `area` (undefined: pages open to
 * everyone signed in, such as their account and notifications). A page that
 * is one of its section's (`page`) must be among the role's pages of it.
 */
export function access(
  session: SessionState,
  area?: Area,
  page?: SubPath,
): Access {
  const { user } = session;
  const open = session.status === 'signedIn' || session.status === 'offline';
  if (!open || !user) return 'sign-in';
  if (session.mustChangePassword) return 'change-password';
  if (!area) return 'ok';
  const section = navFor(user).find((n) => n.area === area);
  if (!section) return 'no-access';
  if (!page || page === AREAS[area].to) return 'ok';
  return section.pages?.some((p) => p.to === page) ? 'ok' : 'no-access';
}

/**
 * Which of a section's pages `pathname` is on: the longest that it starts
 * with, so a person's own page (/people/<id>) counts as the list's.
 */
export function currentPage(
  pages: readonly SubPage[],
  pathname: string,
): SubPage | undefined {
  return pages
    .filter((p) => pathname === p.to || pathname.startsWith(`${p.to}/`))
    .sort((a, b) => b.to.length - a.to.length)[0];
}

/**
 * Whether `user` may open `path` (no query): its section is theirs and, if
 * the section has pages, `path` is on one of them (or below one, such as a
 * record of a list). Links on shared screens use it to skip dead ends.
 */
export function mayOpen(user: User, path: string): boolean {
  const area = (Object.keys(AREAS) as Area[]).find((a) => {
    const to: string = AREAS[a].to;
    return path === to || path.startsWith(`${to}/`);
  });
  const section = area && navFor(user).find((n) => n.area === area);
  if (!area || !section) return false;
  // A section page (of any role) needs the role to have that page, as the
  // page itself checks; a record below one needs only the section, as its
  // page checks (a buyer opens a deal without the Deals list).
  const page = ALL_PAGES.find((p) => p.to === path);
  if (!page) return true;
  if (!section.pages) return page.to === AREAS[area].to;
  return section.pages.some((p) => p.to === page.to);
}

/** Every section page of every role, once. */
const ALL_PAGES: readonly SubPage[] = [
  ...new Map(
    Object.values(NAV)
      .flat()
      .flatMap((n) => n.pages ?? [])
      .map((p) => [p.to, p] as const),
  ).values(),
];

/**
 * Where to go after signing in: back to `target` if this person may open
 * it (it may have been another person's page, before a sign-out), else home.
 */
export function landingFor(user: User, target: string | undefined): string {
  if (!target) return homeOf(user);
  const path = target.split(/[?#]/)[0] ?? target;
  const area = (Object.keys(AREAS) as Area[]).find((a) => {
    const to: string = AREAS[a].to;
    return path === to || path.startsWith(`${to}/`);
  });
  return area && !navFor(user).some((n) => n.area === area)
    ? homeOf(user)
    : target;
}
