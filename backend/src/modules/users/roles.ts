import { id } from 'ethers';

/**
 * The exchange's roles. `super_admin` is the platform operator (key index 0,
 * the contracts' DEFAULT_ADMIN_ROLE); the other eleven are AccessRegistry roles.
 */
export enum Role {
  SUPER_ADMIN = 'super_admin',
  ADMIN = 'admin',
  ACCOUNTS = 'accounts',
  AUDITOR = 'auditor',
  WAREHOUSE = 'warehouse',
  BUYER = 'buyer',
  /** Deposits crop for receipts and sells them, or lists produce of their own. */
  SELLER = 'seller',
  /**
   * Quality inspector: staff the super admin registers, assigned by admins to
   * warehouse sites, who check crop and issue QCs there before the operators
   * take it in, and confirm the operators' re-checks. Last, so
   * the demo accounts' numbers and NIDs made before it stay the same.
   */
  INSPECTOR = 'inspector',
  /**
   * A partner bank's staff, registered by the super admin and placed at one
   * bank for good (LoanBook): they decide that bank's loans. Last, as the
   * inspector, so the demo numbers made before it stay the same.
   */
  LENDER = 'lender',
  /**
   * Office staff who record each WeGro loan application and send it to
   * CRM. Last, so the demo numbers made before it stay the same.
   */
  OPERATIONS = 'operations',
  /** Office staff who recommend a WeGro loan's terms, or decline it. */
  CRM = 'crm',
  /**
   * Office staff who settle WeGro loans with crop: they agree a price with
   * the seller of a Loan Settlement receipt and confirm it, or hand the
   * receipt back. Last, so the demo numbers made before it stay the same.
   */
  OUTPUT = 'output',
}

export type ParticipantRole = Exclude<Role, Role.SUPER_ADMIN>;

export const PARTICIPANT_ROLES = Object.values(Role).filter(
  (r): r is ParticipantRole => r !== Role.SUPER_ADMIN,
);

/** Staff roles: only the super admin registers, verifies or rejects them (as on-chain). */
export const STAFF_ROLES: ReadonlySet<Role> = new Set([
  Role.ADMIN,
  Role.ACCOUNTS,
  Role.AUDITOR,
  Role.INSPECTOR,
  Role.LENDER,
  Role.OPERATIONS,
  Role.CRM,
  Role.OUTPUT,
]);

export const isStaffRole = (role: Role) => STAFF_ROLES.has(role);

/**
 * Office roles: the super admin holds every one of their powers (adding,
 * editing, removing, approving), never those of people outside the office
 * or the quality inspector's (a check needs a second person).
 */
export const OFFICE_ROLES: ReadonlySet<Role> = new Set([
  Role.ADMIN,
  Role.ACCOUNTS,
  Role.AUDITOR,
  Role.OPERATIONS,
  Role.CRM,
  Role.OUTPUT,
]);

/** Whether someone with `actual` may act as `role`: the role itself, or the super admin for an office role. */
export const actsAs = (actual: Role, role: Role): boolean =>
  actual === role || (actual === Role.SUPER_ADMIN && OFFICE_ROLES.has(role));

/**
 * Whether someone holds `role`. Most people have the one; someone who signed
 * up as both buyer and seller holds each of them, and their permissions merge.
 */
export const holdsRole = (
  user: { role: Role; extraRoles?: readonly Role[] | null },
  role: Role,
): boolean => user.role === role || !!user.extraRoles?.includes(role);

/** Every role someone holds, the main one first. */
export const allRoles = (user: {
  role: Role;
  extraRoles?: readonly Role[] | null;
}): Role[] => [user.role, ...(user.extraRoles ?? [])];

/** On-chain role id: keccak256 of the Solidity constant's name, as in Roles.sol. */
export const CHAIN_ROLE: Readonly<Record<ParticipantRole, string>> = {
  [Role.ADMIN]: id('ADMIN_ROLE'),
  [Role.ACCOUNTS]: id('ACCOUNTS_ROLE'),
  [Role.AUDITOR]: id('AUDITOR_ROLE'),
  [Role.WAREHOUSE]: id('WAREHOUSE_ROLE'),
  [Role.BUYER]: id('BUYER_ROLE'),
  [Role.SELLER]: id('SELLER_ROLE'),
  [Role.INSPECTOR]: id('INSPECTOR_ROLE'),
  [Role.LENDER]: id('LENDER_ROLE'),
  [Role.OPERATIONS]: id('OPERATIONS_ROLE'),
  [Role.CRM]: id('CRM_ROLE'),
  [Role.OUTPUT]: id('OUTPUT_ROLE'),
};

/** On-chain role id -> role, for decoding events in O(1). */
export const ROLE_BY_CHAIN_ID: ReadonlyMap<string, ParticipantRole> = new Map(
  PARTICIPANT_ROLES.map((r) => [CHAIN_ROLE[r], r]),
);

/** Mirrors AccessRegistry.Status (None is never stored: no row means none). */
export enum ParticipantStatus {
  PENDING = 'pending',
  VERIFIED = 'verified',
  REJECTED = 'rejected',
}

export const STATUS_BY_CHAIN: Readonly<Record<number, ParticipantStatus>> = {
  1: ParticipantStatus.PENDING,
  2: ParticipantStatus.VERIFIED,
  3: ParticipantStatus.REJECTED,
};
