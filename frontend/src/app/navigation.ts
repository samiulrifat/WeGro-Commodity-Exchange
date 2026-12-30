import {
  Activity,
  BookOpen,
  Building2,
  ChartCandlestick,
  HandCoins,
  History,
  Landmark,
  Hourglass,
  LayoutDashboard,
  type LucideIcon,
  ShieldAlert,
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
  'auditor',
  'inspector',
  'lender',
  'operations',
  'crm',
  'output',
]);
export const isStaff = (role: Role) => STAFF.has(role);

/** Office roles: the super admin holds every one of their powers. */
const OFFICE_ROLES: ReadonlySet<Role> = new Set<Role>([
  'admin',
  'accounts',
  'auditor',
  'operations',
  'crm',
  'output',
]);

/** The office's dashboard (queues, figures, trends); everyone else has their own. */
export const hasOfficeDashboard = (role: Role) =>
  role === 'super_admin' || OFFICE_ROLES.has(role);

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

/**
 * Each area of the app: where it starts, its icon and, when its start is
 * one of its pages, the root its pages live under.
 */
export const AREAS = {
  dashboard: { to: '/dashboard', icon: LayoutDashboard },
  people: { to: '/people', icon: Users },
  warehouse: { to: '/warehouse', icon: Warehouse },
  exchange: { to: '/exchange', icon: ChartCandlestick },
  payments: {
    to: '/payments/buyer-payments',
    root: '/payments',
    icon: Landmark,
  },
  catalog: { to: '/catalog', icon: BookOpen },
  surveillance: { to: '/surveillance', icon: ShieldAlert },
  audit: { to: '/audit', icon: History },
  system: { to: '/system', icon: Activity },
  status: { to: '/status', icon: Hourglass },
  bank: { to: '/bank', icon: Building2 },
  loans: { to: '/loans', icon: HandCoins },
} as const satisfies Record<
  string,
  { to: string; root?: string; icon: LucideIcon }
>;

export type Area = keyof typeof AREAS;

/** The area `path` is in, if any. */
export function areaOf(path: string): Area | undefined {
  return (Object.keys(AREAS) as Area[]).find((a) => {
    const area = AREAS[a];
    const root: string = 'root' in area ? area.root : area.to;
    return path === root || path.startsWith(`${root}/`);
  });
}

/** The words for each menu entry (nav.<label> in the translations). */
export type NavLabel =
  | 'dashboard'
  | 'people'
  | 'warehouse'
  | 'receipts'
  | 'myReceipts'
  | 'exchange'
  | 'payments'
  | 'catalog'
  | 'surveillance'
  | 'audit'
  | 'system'
  | 'status'
  | 'myBank'
  | 'loans'
  | 'myLoans'
  | 'bankCrop';

/** A page inside a section with several (nav.sub.<label>). */
export type SubLabel =
  | 'allPeople'
  | 'pendingPeople'
  | 'registerPerson'
  | 'detailChanges'
  | 'bankDetails'
  | 'lenders'
  | 'allLoans'
  | 'settlements'
  | 'units'
  | 'produce'
  | 'products'
  | 'allReceipts'
  | 'qualityChecks'
  | 'myQualityChecks'
  | 'lotRegister'
  | 'sites'
  | 'mySite'
  | 'mySites'
  | 'collections'
  | 'wegroReceipts'
  | 'bankReceipts'
  | 'myCollections'
  | 'markets'
  | 'orders'
  | 'myOrders'
  | 'trades'
  | 'myTrades'
  | 'buyerPayments'
  | 'sellerPayouts'
  | 'settlementPayouts'
  | 'paymentAccounts'
  | 'alerts'
  | 'surveillanceRules'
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
  | '/people/lenders'
  | '/catalog/units'
  | '/catalog/produce'
  | '/catalog/products'
  | '/warehouse'
  | '/warehouse/quality-checks'
  | '/warehouse/lots'
  | '/warehouse/lender-receipts'
  | '/warehouse/sites'
  | '/warehouse/collections'
  | '/exchange'
  | '/exchange/orders'
  | '/exchange/trades'
  | '/payments/buyer-payments'
  | '/payments/seller-payouts'
  | '/payments/settlement-payouts'
  | '/payments/accounts'
  | '/loans'
  | '/loans/settlements'
  | '/surveillance'
  | '/surveillance/rules'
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
/** The standard products: what is traded, of what quality, where. */
const PRODUCTS = sub('/catalog/products', 'products');
const catalog = (...pages: SubPage[]) => item('catalog', 'catalog', pages);
const WHOLE_CATALOG = catalog(UNITS, PRODUCE, PRODUCTS);
/** The produce and the products, for those who trade or store them. */
const PRODUCE_ONLY = catalog(PRODUCE, PRODUCTS);

const RECEIPTS = sub('/warehouse', 'allReceipts');
/** The inspectors' QCs for crop brought in, before and after the site takes it in. */
const QUALITY_CHECKS = sub('/warehouse/quality-checks', 'qualityChecks');
/** Which receipt's crop each unit of each lot holds, and its kg. */
const LOTS = sub('/warehouse/lots', 'lotRegister');
/** Requests to collect crop: the site hands it over, an admin settles disputes. */
const COLLECTIONS = sub('/warehouse/collections', 'collections');
/** WeGro's own crop, taken in loan settlements: admins sell and collect it, auditors look. */
const WEGRO_RECEIPTS = sub('/warehouse/lender-receipts', 'wegroReceipts');
const WAREHOUSE = item('warehouse', 'warehouse', [
  RECEIPTS,
  QUALITY_CHECKS,
  LOTS,
  sub('/warehouse/sites', 'sites'),
]);
/** The office's, with the collections (Accounts has no part in them). */
const WAREHOUSE_OFFICE = item('warehouse', 'warehouse', [
  ...WAREHOUSE.pages!,
  COLLECTIONS,
  WEGRO_RECEIPTS,
]);
/** A trader's receipts and the collections they asked for. */
const MY_WAREHOUSE = item('warehouse', 'myReceipts', [
  RECEIPTS,
  sub('/warehouse/collections', 'myCollections'),
]);
/** A seller's too, with the QCs issued for the crop they bring. */
const SELLER_WAREHOUSE = item('warehouse', 'myReceipts', [
  RECEIPTS,
  sub('/warehouse/quality-checks', 'myQualityChecks'),
  sub('/warehouse/collections', 'myCollections'),
]);
/**
 * Buyers' proofs of paying for their trades, checked by Accounts; sellers
 * paid out for their paid trades; and WeGro's own accounts buyers pay
 * into: Accounts' and the super admin's.
 */
const PAYMENTS = item('payments', 'payments', [
  sub('/payments/buyer-payments', 'buyerPayments'),
  sub('/payments/seller-payouts', 'sellerPayouts'),
  sub('/payments/settlement-payouts', 'settlementPayouts'),
  sub('/payments/accounts', 'paymentAccounts'),
]);
/**
 * The exchange: each product's order book, orders and the trades they make.
 * Traders see their own; the office sees everyone's.
 */
const MARKETS = sub('/exchange', 'markets');
const EXCHANGE = item('exchange', 'exchange', [
  MARKETS,
  sub('/exchange/orders', 'orders'),
  sub('/exchange/trades', 'trades'),
]);
const MY_EXCHANGE = item('exchange', 'exchange', [
  MARKETS,
  sub('/exchange/orders', 'myOrders'),
  sub('/exchange/trades', 'myTrades'),
]);
/**
 * Market surveillance: auditors review the alerts the rules raise; admins
 * set the rules' thresholds, and never see the alerts.
 */
const ALERTS = sub('/surveillance', 'alerts');
const RULES = sub('/surveillance/rules', 'surveillanceRules');
const SURVEILLANCE = item('surveillance', 'surveillance', [ALERTS, RULES]);
const SURVEILLANCE_RULES = item('surveillance', 'surveillance', [RULES]);
const LEDGER_ACTIVITY = sub('/audit', 'ledgerActivity');
const LEDGER_CHECKS = sub('/audit/checks', 'ledgerChecks');
const REQUEST_LOG = sub('/audit/log', 'requestLog');
const SYSTEM = item('system', 'system', [
  sub('/system', 'systemStatus'),
  sub('/system/jobs', 'scheduledJobs'),
]);

/** WeGro and the partner banks that lend against receipts. */
const LENDERS = sub('/people/lenders', 'lenders');

/** Loans against receipts: a bank's staff see their bank's. */
const LOANS = item('loans', 'loans');
/** The office sees every loan, and the WeGro loans settled with crop (Output settles them). */
const LOANS_OFFICE = item('loans', 'loans', [
  sub('/loans', 'allLoans'),
  sub('/loans/settlements', 'settlements'),
]);

const OFFICE: NavItem[] = [
  item('dashboard', 'dashboard'),
  item('people', 'people', [
    sub('/people', 'allPeople'),
    sub('/people/pending', 'pendingPeople'),
    sub('/people/new', 'registerPerson'),
    sub('/people/changes', 'detailChanges'),
    sub('/people/bank-details', 'bankDetails'),
    LENDERS,
  ]),
  WAREHOUSE_OFFICE,
  EXCHANGE,
  LOANS_OFFICE,
  WHOLE_CATALOG,
  SURVEILLANCE_RULES,
  item('audit', 'audit', [LEDGER_ACTIVITY, LEDGER_CHECKS]),
  SYSTEM,
];

/**
 * What each role sees, in order; the first is where they land after
 * signing in. Areas not listed are refused (the backend refuses the calls
 * behind them too, or they are not this role's work).
 */
export const NAV: Record<Role, readonly NavItem[]> = {
  // The super admin also keeps WeGro's payment accounts and reads the request log.
  // The super admin also reviews surveillance alerts, as auditors do.
  super_admin: OFFICE.flatMap((n) =>
    n.area === 'exchange'
      ? [n, PAYMENTS]
      : n.area === 'audit'
        ? [
            item('audit', 'audit', [
              LEDGER_ACTIVITY,
              LEDGER_CHECKS,
              REQUEST_LOG,
            ]),
          ]
        : n.area === 'surveillance'
          ? [SURVEILLANCE]
          : [n],
  ),
  admin: OFFICE,
  accounts: [
    item('dashboard', 'dashboard'),
    PAYMENTS,
    LOANS_OFFICE,
    EXCHANGE,
    WAREHOUSE,
    PRODUCE_ONLY,
    item('audit', 'audit', [LEDGER_ACTIVITY]),
  ],
  // WeGro's loan applications: Operations records them, CRM sets their terms.
  operations: [item('dashboard', 'dashboard'), LOANS],
  crm: [item('dashboard', 'dashboard'), LOANS],
  // WeGro loans settled with crop: Output agrees the price with the seller
  // and confirms it, looking at the receipts and the market's prices.
  output: [
    item('dashboard', 'dashboard'),
    item('loans', 'loans', [sub('/loans/settlements', 'settlements')]),
    item('warehouse', 'warehouse', [RECEIPTS]),
    item('exchange', 'exchange', [MARKETS]),
  ],
  auditor: [
    item('dashboard', 'dashboard'),
    SURVEILLANCE,
    item('audit', 'audit', [LEDGER_ACTIVITY, LEDGER_CHECKS, REQUEST_LOG]),
    item('people', 'people', [sub('/people', 'allPeople'), LENDERS]),
    WAREHOUSE_OFFICE,
    EXCHANGE,
    LOANS_OFFICE,
    WHOLE_CATALOG,
    SYSTEM,
  ],
  warehouse: [
    item('dashboard', 'dashboard'),
    item('warehouse', 'receipts', [
      RECEIPTS,
      QUALITY_CHECKS,
      COLLECTIONS,
      LOTS,
      sub('/warehouse/sites', 'mySite'),
    ]),
    PRODUCE_ONLY,
  ],
  // A quality inspector: the crop they check, and what is stored at the sites they cover.
  inspector: [
    item('dashboard', 'dashboard'),
    item('warehouse', 'receipts', [
      QUALITY_CHECKS,
      RECEIPTS,
      LOTS,
      sub('/warehouse/sites', 'mySites'),
    ]),
    PRODUCE_ONLY,
  ],
  // A lender's staff member: their bank's applications and loans, the bank,
  // its staff and the crop it holds.
  lender: [
    item('dashboard', 'dashboard'),
    LOANS,
    // Their bank's sell orders and trades, for the crop it holds.
    MY_EXCHANGE,
    // The crop their bank claimed on defaults: they sell and collect it.
    item('warehouse', 'bankCrop', [
      sub('/warehouse/lender-receipts', 'bankReceipts'),
      sub('/warehouse/collections', 'myCollections'),
    ]),
    item('bank', 'myBank'),
  ],
  // Traders land on their own dashboard; their stored produce is on receipts.
  buyer: [
    item('dashboard', 'dashboard'),
    MY_EXCHANGE,
    MY_WAREHOUSE,
    PRODUCE_ONLY,
  ],
  seller: [
    item('dashboard', 'dashboard'),
    MY_EXCHANGE,
    SELLER_WAREHOUSE,
    item('loans', 'myLoans'),
    PRODUCE_ONLY,
  ],
};

/** Someone not verified yet sees only where their registration stands. */
const PENDING: readonly NavItem[] = [item('status', 'status')];

type User = NonNullable<SessionState['user']>;

/** Whose menu comes first for someone with several. */
const MERGE_ORDER: readonly Role[] = ['seller', 'buyer'];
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

/**
 * Whether a role's `section` of `area` has `page`. A section with pages
 * opens only those, its start too: an admin has Surveillance's rules, not
 * its alerts at /surveillance. A section of one page opens only its start.
 */
export function onPage(section: NavItem, area: Area, page: SubPath): boolean {
  if (!section.pages) return page === AREAS[area].to;
  return section.pages.some((p) => p.to === page);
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
  if (!page) return 'ok';
  return onPage(section, area, page) ? 'ok' : 'no-access';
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
  const area = areaOf(path);
  const section = area && navFor(user).find((n) => n.area === area);
  if (!area || !section) return false;
  // A section page (of any role) needs the role to have that page, as the
  // page itself checks; a record below one needs only the section, as its
  // page checks.
  const page = ALL_PAGES.find((p) => p.to === path);
  if (!page) return true;
  return onPage(section, area, page.to);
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
  const area = areaOf(path);
  return area && !navFor(user).some((n) => n.area === area)
    ? homeOf(user)
    : target;
}
