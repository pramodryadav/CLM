import { Router } from 'express';
import { z } from 'zod';
import { db } from '../../db/knex';
import { sendCsv, toCsv } from '../../lib/csv';
import { badRequest } from '../../lib/errors';
import { dateString, parse } from '../../lib/http';
import { authenticate, requirePermission } from '../../middleware/auth';
import { auditFilterSchema, AUDIT_COLUMNS, filteredAudit } from '../audit/audit.routes';
import { auditFor, writeAudit } from '../audit/audit.service';
import { listQuerySchema } from '../contracts/contracts.schemas';
import { filteredContracts, LIST_COLUMNS, tagsFor, withNames } from '../contracts/contracts.shared';
import { STATUSES } from '../contracts/lifecycle';
import { visibleContracts } from '../contracts/visibility';

export const MAX_EXPORT_ROWS = 50_000;
const stamp = () => new Date().toISOString().slice(0, 10);

// ---------- exports (/api/exports) ----------

export const exportsRouter = Router();
exportsRouter.use(authenticate);

const CONTRACT_CSV = [
  { key: 'referenceNumber', header: 'Reference' },
  { key: 'title', header: 'Title' },
  { key: 'typeName', header: 'Type' },
  { key: 'status', header: 'Status' },
  { key: 'partyName', header: 'Counterparty' },
  { key: 'legalEntityName', header: 'Our legal entity' },
  { key: 'businessOwnerName', header: 'Business owner' },
  { key: 'legalOwnerName', header: 'Legal owner' },
  { key: 'startDate', header: 'Start date' },
  { key: 'endDate', header: 'End date' },
  { key: 'noticeDeadline', header: 'Notice deadline' },
  { key: 'noticePeriodDays', header: 'Notice period (days)' },
  { key: 'autoRenew', header: 'Auto-renew' },
  { key: 'renewalTermMonths', header: 'Renewal term (months)' },
  { key: 'executedDate', header: 'Executed date' },
  { key: 'value', header: 'Value' },
  { key: 'currency', header: 'Currency' },
  { key: 'tags', header: 'Tags' },
  { key: 'isRestricted', header: 'Restricted' },
  { key: 'updatedAt', header: 'Last updated' },
];

exportsRouter.get('/contracts.csv', requirePermission('contract:export'), async (req, res) => {
  const { page: _p, pageSize: _ps, ...f } = parse(listQuerySchema, { ...req.query, page: 1, pageSize: 1 });
  const q = filteredContracts(req.user!, f);
  const [{ total }] = await q.clone().count({ total: '*' });
  if (Number(total) > MAX_EXPORT_ROWS) throw badRequest(`That is ${total} contracts. Narrow the filters to at most ${MAX_EXPORT_ROWS} rows.`);

  const rows = await withNames(q.clone()).select(LIST_COLUMNS).orderBy('c.reference_number');
  const tags = await tagsFor(rows.map((r) => r.id));
  const data = rows.map((r) => ({ ...r, tags: (tags.get(r.id) ?? []).join(', ') }));

  const { sort: _s, dir: _d, ...filters } = f;
  await writeAudit(db, auditFor(req, { action: 'contract.export', entityType: 'export', details: { rows: data.length, filters } }));
  sendCsv(res, `contracts-${stamp()}.csv`, toCsv(CONTRACT_CSV, data));
});

exportsRouter.get('/audit.csv', requirePermission('audit:export'), async (req, res) => {
  const f = parse(auditFilterSchema, req.query);
  const q = filteredAudit(req.user!, f);
  const [{ total }] = await q.clone().count({ total: '*' });
  if (Number(total) > MAX_EXPORT_ROWS * 2) throw badRequest(`That is ${total} entries. Narrow the date range to at most ${MAX_EXPORT_ROWS * 2} rows.`);
  const rows = await q.clone().orderBy('id').select(AUDIT_COLUMNS);
  await writeAudit(db, auditFor(req, { action: 'audit.export', entityType: 'export', details: { rows: rows.length, filters: f } }));
  sendCsv(
    res,
    `audit-log-${stamp()}.csv`,
    toCsv(
      [
        { key: 'id', header: 'ID' },
        { key: 'createdAt', header: 'Time (UTC)' },
        { key: 'userEmail', header: 'User' },
        { key: 'action', header: 'Action' },
        { key: 'entityType', header: 'Entity type' },
        { key: 'entityId', header: 'Entity ID' },
        { key: 'details', header: 'Details' },
        { key: 'ipAddress', header: 'IP address' },
      ],
      rows,
    ),
  );
});

// ---------- reports (/api/reports) ----------

export const reportsRouter = Router();
reportsRouter.use(authenticate, requirePermission('report:read'));

const GROUPS = {
  party: { key: 'c.party_id', label: 'p.name', join: (q: ReturnType<typeof visibleContracts>) => q.join('parties as p', 'p.id', 'c.party_id') },
  type: { key: 'c.contract_type_id', label: 't.name', join: (q: ReturnType<typeof visibleContracts>) => q.join('contract_types as t', 't.id', 'c.contract_type_id') },
  entity: { key: 'c.legal_entity_id', label: "COALESCE(le.name, '(none)')", join: (q: ReturnType<typeof visibleContracts>) => q.leftJoin('legal_entities as le', 'le.id', 'c.legal_entity_id') },
  owner: { key: 'c.business_owner_id', label: 'u.name', join: (q: ReturnType<typeof visibleContracts>) => q.join('users as u', 'u.id', 'c.business_owner_id') },
  month: { key: "DATE_FORMAT(c.start_date, '%Y-%m')", label: "COALESCE(DATE_FORMAT(c.start_date, '%Y-%m'), '(no start date)')", join: (q: ReturnType<typeof visibleContracts>) => q },
  status: { key: 'c.status', label: 'c.status', join: (q: ReturnType<typeof visibleContracts>) => q },
} as const;

const summarySchema = z
  .object({
    groupBy: z.enum(Object.keys(GROUPS) as [keyof typeof GROUPS, ...(keyof typeof GROUPS)[]]).default('party'),
    // Comma-separated statuses; default: contracts in force.
    statuses: z
      .string()
      .default('signed,active')
      .transform((s) => s.split(',').map((x) => x.trim()).filter(Boolean))
      .pipe(z.array(z.enum(STATUSES)).min(1)),
    startFrom: dateString.optional(),
    startTo: dateString.optional(),
    typeId: z.coerce.number().int().positive().optional(),
    format: z.enum(['json', 'csv']).default('json'),
  })
  .strict();

/**
 * Contract value totals (FR-11.3). Totals are kept per currency: adding EUR to USD without exchange
 * rates would give a meaningless number.
 */
reportsRouter.get('/value-summary', async (req, res) => {
  const f = parse(summarySchema, req.query);
  const g = GROUPS[f.groupBy];
  const q = g.join(visibleContracts(req.user!)).whereIn('c.status', f.statuses);
  if (f.startFrom) q.where('c.start_date', '>=', f.startFrom);
  if (f.startTo) q.where('c.start_date', '<=', f.startTo);
  if (f.typeId) q.where('c.contract_type_id', f.typeId);

  const rows = (await q
    .groupByRaw(`${g.key}, ${g.label}, c.currency`)
    .select(db.raw(`${g.key} as group_key`), db.raw(`${g.label} as label`), 'c.currency')
    .count({ contracts: '*' })
    .sum({ total_value: 'c.value' })
    .count({ with_value: 'c.value' })
    .orderByRaw(f.groupBy === 'month' ? 'group_key IS NULL, group_key' : 'SUM(c.value) DESC, label')) as unknown as Array<{ groupKey: string | number | null; label: string; currency: string; contracts: number; totalValue: number | null; withValue: number }>;

  const items = rows.map((r) => ({
    groupKey: r.groupKey,
    label: r.label,
    currency: r.currency,
    contracts: Number(r.contracts),
    withoutValue: Number(r.contracts) - Number(r.withValue),
    totalValue: Number(r.totalValue ?? 0),
  }));
  const totals: Record<string, { contracts: number; totalValue: number }> = {};
  for (const r of items) {
    totals[r.currency] ??= { contracts: 0, totalValue: 0 };
    totals[r.currency].contracts += r.contracts;
    totals[r.currency].totalValue = Math.round((totals[r.currency].totalValue + r.totalValue) * 100) / 100;
  }

  if (f.format === 'csv') {
    await writeAudit(db, auditFor(req, { action: 'report.export', entityType: 'export', details: { report: 'value-summary', groupBy: f.groupBy, statuses: f.statuses } }));
    return sendCsv(
      res,
      `value-by-${f.groupBy}-${stamp()}.csv`,
      toCsv(
        [
          { key: 'label', header: f.groupBy[0].toUpperCase() + f.groupBy.slice(1) },
          { key: 'currency', header: 'Currency' },
          { key: 'contracts', header: 'Contracts' },
          { key: 'totalValue', header: 'Total value' },
          { key: 'withoutValue', header: 'Contracts without a value' },
        ],
        items,
      ),
    );
  }
  res.json({ groupBy: f.groupBy, statuses: f.statuses, items, totals });
});
