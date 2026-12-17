import { z } from 'zod';
import { dateString, pageQuery } from '../../lib/http';
import { STATUSES } from './lifecycle';

export const CONTRACT_STATUSES = STATUSES;

const tagName = z
  .string()
  .trim()
  .toLowerCase()
  .min(1)
  .max(50)
  .regex(/^[\p{L}\p{N}][\p{L}\p{N} _.-]*$/u, 'Tags may contain letters, numbers, spaces, - _ .');

const money = z.number().min(0).max(9_999_999_999_999.99);
const currency = z
  .string()
  .trim()
  .toUpperCase()
  .regex(/^[A-Z]{3}$/, 'Use a 3-letter currency code');

const fields = {
  title: z.string().trim().min(1).max(300),
  referenceNumber: z.string().trim().min(1).max(64).optional(),
  contractTypeId: z.number().int().positive(),
  partyId: z.number().int().positive(),
  legalEntityId: z.number().int().positive().nullable(),
  businessOwnerId: z.number().int().positive(),
  legalOwnerId: z.number().int().positive().nullable(),
  startDate: dateString.nullable(),
  endDate: dateString.nullable(),
  executedDate: dateString.nullable(),
  value: money.nullable(),
  currency,
  description: z.string().max(20_000).nullable(),
  tags: z.array(tagName).max(20),
  autoRenew: z.boolean(),
  renewalTermMonths: z.number().int().min(1).max(120).nullable(),
  noticePeriodDays: z.number().int().min(0).max(730).nullable(),
};

export const createContractSchema = z
  .object({
    ...fields,
    legalEntityId: fields.legalEntityId.optional(),
    businessOwnerId: fields.businessOwnerId.optional(), // defaults to the creator
    legalOwnerId: fields.legalOwnerId.optional(),
    startDate: fields.startDate.optional(),
    endDate: fields.endDate.optional(),
    executedDate: fields.executedDate.optional(),
    value: fields.value.optional(),
    currency: fields.currency.default('USD'),
    description: fields.description.optional(),
    tags: fields.tags.default([]),
    autoRenew: fields.autoRenew.default(false),
    renewalTermMonths: fields.renewalTermMonths.optional(),
    noticePeriodDays: fields.noticePeriodDays.optional(),
  })
  .strict();

export const updateContractSchema = z.object(fields).partial().strict();

export function datesInOrder(start?: string | null, end?: string | null): boolean {
  return !start || !end || start <= end;
}

const optInt = z.preprocess((v) => (v === '' || v === undefined ? undefined : v), z.coerce.number().int().positive().optional());
const optNum = z.preprocess((v) => (v === '' || v === undefined ? undefined : v), z.coerce.number().min(0).optional());
const optDate = z.preprocess((v) => (v === '' || v === undefined ? undefined : v), dateString.optional());

export const SORT_COLUMNS = {
  title: 'c.title',
  referenceNumber: 'c.reference_number',
  status: 'c.status',
  endDate: 'c.end_date',
  noticeDeadline: 'c.notice_deadline',
  startDate: 'c.start_date',
  value: 'c.value',
  updatedAt: 'c.updated_at',
  createdAt: 'c.created_at',
  partyName: 'p.name',
} as const;

export const listQuerySchema = pageQuery.extend({
  q: z.string().trim().max(200).optional(),
  // Also search inside uploaded documents (default on).
  inDocuments: z.enum(['true', 'false']).default('true'),
  status: z.preprocess((v) => (v === '' ? undefined : v), z.enum(CONTRACT_STATUSES).optional()),
  typeId: optInt,
  partyId: optInt,
  ownerId: optInt, // matches business owner or legal owner
  entityId: optInt,
  tag: z.string().trim().toLowerCase().max(50).optional(),
  startFrom: optDate,
  startTo: optDate,
  endFrom: optDate,
  endTo: optDate,
  noticeFrom: optDate,
  noticeTo: optDate,
  valueMin: optNum,
  valueMax: optNum,
  sort: z.enum(Object.keys(SORT_COLUMNS) as [keyof typeof SORT_COLUMNS, ...(keyof typeof SORT_COLUMNS)[]]).default('updatedAt'),
  dir: z.enum(['asc', 'desc']).default('desc'),
});

export const transferSchema = z
  .object({
    businessOwnerId: z.number().int().positive().optional(),
    legalOwnerId: z.number().int().positive().nullable().optional(),
  })
  .strict()
  .refine((v) => v.businessOwnerId !== undefined || v.legalOwnerId !== undefined, 'Provide at least one owner');

export const transferAllSchema = z
  .object({ fromUserId: z.number().int().positive(), toUserId: z.number().int().positive() })
  .strict()
  .refine((v) => v.fromUserId !== v.toUserId, 'Choose two different users');

export const statusChangeSchema = z
  .object({ to: z.enum(STATUSES), comment: z.string().trim().max(2000).nullish() })
  .strict();

export const linkSchema = z
  .object({ targetContractId: z.number().int().positive(), type: z.enum(['amendment_of', 'renewal_of', 'child_of', 'related']) })
  .strict();

export const accessSchema = z.object({ userIds: z.array(z.number().int().positive()).max(200) }).strict();
export const restrictSchema = z.object({ isRestricted: z.boolean() }).strict();
export const commentSchema = z.object({ body: z.string().trim().min(1).max(5000) }).strict();
