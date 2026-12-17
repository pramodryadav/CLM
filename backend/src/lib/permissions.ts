export const ROLES = ['admin', 'legal', 'requester', 'approver', 'viewer', 'auditor'] as const;
export type Role = (typeof ROLES)[number];

const ALL: readonly Role[] = ROLES;
const ADMIN: readonly Role[] = ['admin'];
const LEGAL: readonly Role[] = ['admin', 'legal'];
const CREATORS: readonly Role[] = ['admin', 'legal', 'requester'];

/**
 * Single source of truth for role permissions (BRD Section 5).
 * `requester` write access is further limited to contracts they own; see canModifyContract.
 */
export const PERMISSIONS = {
  'contract:read': ALL,
  'contract:create': CREATORS,
  'contract:update': CREATORS,
  'contract:transfer': LEGAL,
  'document:upload': CREATORS,
  'document:markExecuted': LEGAL,
  'party:read': ALL,
  'party:write': LEGAL,
  'user:manage': ADMIN,
  'config:manage': ADMIN, // contract types, legal entities
  'audit:read': ['admin', 'auditor'],
  'contract:submit': CREATORS, // also requires being allowed to modify that contract
  'contract:status': LEGAL, // manual lifecycle moves (sign, activate, terminate, reopen)
  'contract:restrict': LEGAL, // mark restricted and manage the access list
  'comment:create': ['admin', 'legal', 'requester', 'approver'],
  'approvalRule:manage': ADMIN,
  'settings:manage': ADMIN,
  'contract:delete': LEGAL, // soft delete; blocked by legal hold and retention
  'contract:restore': ADMIN,
  'contract:legalHold': LEGAL,
  'contract:import': LEGAL,
  'contract:export': ALL, // exports only ever contain contracts the user can see
  'report:read': ALL,
  'audit:export': ['admin', 'auditor'],
} as const satisfies Record<string, readonly Role[]>;

export type Permission = keyof typeof PERMISSIONS;

export function can(role: Role, permission: Permission): boolean {
  return (PERMISSIONS[permission] as readonly Role[]).includes(role);
}

export interface Actor {
  id: number;
  role: Role;
}

/** Admin and legal can modify any contract; a requester only contracts they own or created. */
export function canModifyContract(
  actor: Actor,
  contract: { businessOwnerId: number; createdBy: number },
): boolean {
  if (actor.role === 'admin' || actor.role === 'legal') return true;
  if (actor.role === 'requester') {
    return contract.businessOwnerId === actor.id || contract.createdBy === actor.id;
  }
  return false;
}
