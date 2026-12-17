import type { Request } from 'express';
import type { DbExecutor } from '../../db/knex';

export interface AuditEntry {
  userId?: number | null;
  userEmail?: string | null;
  action: string;
  entityType?: string;
  entityId?: number | string;
  details?: Record<string, unknown>;
  ip?: string | null;
}

/**
 * Pass the active transaction so the audit row commits or rolls back with the change it records.
 */
export async function writeAudit(exec: DbExecutor, entry: AuditEntry): Promise<void> {
  await exec('audit_log').insert({
    user_id: entry.userId ?? null,
    user_email: entry.userEmail ?? null,
    action: entry.action,
    entity_type: entry.entityType ?? null,
    entity_id: entry.entityId === undefined ? null : String(entry.entityId),
    details: entry.details ? JSON.stringify(entry.details) : null,
    ip_address: entry.ip ?? null,
  });
}

/** Build an audit entry pre-filled with the actor and IP from the request. */
export function auditFor(req: Request, entry: Omit<AuditEntry, 'userId' | 'userEmail' | 'ip'>): AuditEntry {
  return { ...entry, userId: req.user?.id ?? null, userEmail: req.user?.email ?? null, ip: req.ip ?? null };
}
