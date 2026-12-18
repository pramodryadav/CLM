import AdmZip from 'adm-zip';
import crypto from 'node:crypto';
import path from 'node:path';
import { parse as parseCsv } from 'csv-parse/sync';
import { env } from '../../config/env';
import { db } from '../../db/knex';
import { computeNoticeDeadline } from '../../lib/dates';
import { badRequest } from '../../lib/errors';
import { scanBuffer } from '../../storage/scanner';
import { storage } from '../../storage/storage';
import { writeAudit } from '../audit/audit.service';
import { createContractSchema, datesInOrder } from '../contracts/contracts.schemas';
import { validateFile } from '../documents/fileValidation';
import { extractAfterUpload } from '../documents/textExtraction';
import { normalizeName } from '../parties/parties.routes';

export const MAX_ROWS = 5000;
const MAX_ZIP_ENTRIES = 2000;
const MAX_TOTAL_UNZIPPED = 2 * 1024 * 1024 * 1024; // 2 GB across all files in one zip

/** Template columns, in order. Starred columns are required. */
export const COLUMNS = [
  { name: 'title', required: true, help: 'Contract title' },
  { name: 'contract_type', required: true, help: 'Must match a contract type name, e.g. NDA' },
  { name: 'counterparty', required: true, help: 'Counterparty name. Matched to an existing one or created' },
  { name: 'reference_number', required: false, help: 'Leave blank to generate one' },
  { name: 'status', required: false, help: 'draft, approved, signed, active, expired or terminated (default draft)' },
  { name: 'start_date', required: false, help: 'YYYY-MM-DD' },
  { name: 'end_date', required: false, help: 'YYYY-MM-DD' },
  { name: 'executed_date', required: false, help: 'YYYY-MM-DD' },
  { name: 'value', required: false, help: 'Number, no currency symbol' },
  { name: 'currency', required: false, help: '3-letter code (default USD)' },
  { name: 'auto_renew', required: false, help: 'yes or no' },
  { name: 'renewal_term_months', required: false, help: 'Required when auto_renew is yes' },
  { name: 'notice_period_days', required: false, help: 'Days before the end date' },
  { name: 'business_owner_email', required: false, help: 'Defaults to you' },
  { name: 'legal_owner_email', required: false, help: '' },
  { name: 'legal_entity', required: false, help: 'Must match one of our legal entities' },
  { name: 'tags', required: false, help: 'Separate with ;' },
  { name: 'description', required: false, help: '' },
  { name: 'restricted', required: false, help: 'yes or no' },
  { name: 'file_name', required: false, help: 'Name of a file in the ZIP to attach' },
] as const;

const IMPORT_STATUSES = ['draft', 'approved', 'signed', 'active', 'expired', 'terminated'] as const;
type ImportStatus = (typeof IMPORT_STATUSES)[number];

export interface RowResult {
  row: number; // spreadsheet row number (header is row 1)
  status: 'ok' | 'error' | 'imported' | 'failed';
  title: string;
  referenceNumber?: string;
  counterparty: string;
  partyAction?: 'existing' | 'create';
  fileName?: string;
  contractId?: number;
  errors: string[];
  warnings: string[];
}

interface PreparedRow {
  result: RowResult;
  body: ReturnType<typeof createContractSchema.parse>;
  status: ImportStatus;
  partyName: string;
  partyId: number | null;
  restricted: boolean;
  fileKey: string | null; // lower-case basename in the zip
}

interface ZipIndex {
  entries: Map<string, AdmZip.IZipEntry>;
  names: string[];
}

export interface ImportInput {
  csv: Buffer;
  zip?: Buffer;
  createMissingParties: boolean;
}

// ---------- parsing ----------

function readCsv(buffer: Buffer): Record<string, string>[] {
  let records: Record<string, string>[];
  try {
    records = parseCsv(buffer, {
      bom: true,
      columns: (header: string[]) => header.map((h) => h.trim().toLowerCase().replace(/\s+/g, '_').replace(/\*$/, '')),
      skip_empty_lines: true,
      trim: true,
      relax_column_count: true,
    });
  } catch (e) {
    throw badRequest(`The CSV file could not be read: ${(e as Error).message}`);
  }
  if (!records.length) throw badRequest('The CSV file has no data rows.');
  if (records.length > MAX_ROWS) throw badRequest(`The CSV has ${records.length} rows. Import at most ${MAX_ROWS} at a time.`);
  const missing = COLUMNS.filter((c) => c.required && !(c.name in records[0])).map((c) => c.name);
  if (missing.length) throw badRequest(`Missing required column(s): ${missing.join(', ')}. Download the template to see the expected columns.`);
  return records;
}

function readZip(buffer: Buffer): ZipIndex {
  let zip: AdmZip;
  try {
    zip = new AdmZip(buffer);
  } catch {
    throw badRequest('The ZIP file could not be opened.');
  }
  const all = zip.getEntries().filter((e) => !e.isDirectory && !e.entryName.startsWith('__MACOSX/') && !path.basename(e.entryName).startsWith('.'));
  if (all.length > MAX_ZIP_ENTRIES) throw badRequest(`The ZIP has ${all.length} files. The limit is ${MAX_ZIP_ENTRIES}.`);
  // Declared sizes are checked here; actual sizes are checked again when each file is unpacked.
  const declared = all.reduce((n, e) => n + e.header.size, 0);
  if (declared > MAX_TOTAL_UNZIPPED) throw badRequest('The ZIP unpacks to more than 2 GB. Split it into smaller batches.');

  const entries = new Map<string, AdmZip.IZipEntry>();
  const dupes = new Set<string>();
  for (const e of all) {
    const key = path.basename(e.entryName).toLowerCase();
    if (entries.has(key)) dupes.add(key);
    entries.set(key, e);
  }
  if (dupes.size) throw badRequest(`The ZIP contains more than one file named: ${[...dupes].slice(0, 5).join(', ')}. File names must be unique.`);
  return { entries, names: [...entries.keys()] };
}

function unpack(entry: AdmZip.IZipEntry): Buffer {
  const max = env.MAX_UPLOAD_MB * 1024 * 1024;
  if (entry.header.size > max) throw new Error(`is larger than ${env.MAX_UPLOAD_MB} MB`);
  const data = entry.getData();
  if (data.length > max) throw new Error(`is larger than ${env.MAX_UPLOAD_MB} MB`);
  return data;
}

const yesNo = (v: string | undefined, field: string, errors: string[]): boolean => {
  if (!v) return false;
  const s = v.toLowerCase();
  if (['yes', 'y', 'true', '1'].includes(s)) return true;
  if (['no', 'n', 'false', '0'].includes(s)) return false;
  errors.push(`${field} must be yes or no`);
  return false;
};

const num = (v: string | undefined, field: string, errors: string[], int = false): number | undefined => {
  if (!v) return undefined;
  const n = Number(v.replace(/[, ]/g, ''));
  if (!Number.isFinite(n) || (int && !Number.isInteger(n))) {
    errors.push(`${field} must be ${int ? 'a whole number' : 'a number'}`);
    return undefined;
  }
  return n;
};

// ---------- validation ----------

async function prepare(input: ImportInput, importerId: number): Promise<{ rows: PreparedRow[]; zip: ZipIndex | null }> {
  const records = readCsv(input.csv);
  const zip = input.zip ? readZip(input.zip) : null;

  const [types, entities, users, existingRefs] = await Promise.all([
    db('contract_types').where({ is_active: true }).select('id', 'name'),
    db('legal_entities').where({ is_active: true }).select('id', 'name'),
    db('users').where({ is_active: true }).select('id', 'email'),
    db('contracts').whereIn('reference_number', records.map((r) => r.reference_number).filter(Boolean)).pluck('reference_number'),
  ]);
  const typeByName = new Map(types.map((t) => [String(t.name).toLowerCase(), t.id as number]));
  const entityByName = new Map(entities.map((e) => [String(e.name).toLowerCase(), e.id as number]));
  const userByEmail = new Map(users.map((u) => [String(u.email).toLowerCase(), u.id as number]));
  const takenRefs = new Set(existingRefs.map(String));

  // Counterparties: one lookup by normalised name for the whole file.
  const partyNames = [...new Set(records.map((r) => (r.counterparty ?? '').trim()).filter(Boolean))];
  const normalized = new Map(partyNames.map((n) => [n, normalizeName(n)]));
  const parties = await db('parties').whereNull('deleted_at').whereIn('name_normalized', [...new Set(normalized.values())].filter(Boolean)).select('id', 'name_normalized');
  const partyByNorm = new Map(parties.map((p) => [p.nameNormalized as string, p.id as number]));

  const seenRefs = new Set<string>();
  const usedFiles = new Set<string>();
  const rows: PreparedRow[] = [];

  records.forEach((r, i) => {
    const errors: string[] = [];
    const warnings: string[] = [];
    const rowNo = i + 2;
    const title = r.title ?? '';
    const partyName = (r.counterparty ?? '').trim();

    const contractTypeId = typeByName.get((r.contract_type ?? '').toLowerCase());
    if (!r.contract_type) errors.push('contract_type is required');
    else if (!contractTypeId) errors.push(`Unknown contract type "${r.contract_type}"`);

    let partyId: number | null = null;
    let partyAction: RowResult['partyAction'];
    if (!partyName) errors.push('counterparty is required');
    else {
      partyId = partyByNorm.get(normalized.get(partyName) ?? '') ?? null;
      partyAction = partyId ? 'existing' : 'create';
      if (!partyId && !input.createMissingParties) errors.push(`Counterparty "${partyName}" does not exist`);
    }

    const status = ((r.status || 'draft').toLowerCase() as ImportStatus);
    if (!IMPORT_STATUSES.includes(status)) errors.push(`status must be one of ${IMPORT_STATUSES.join(', ')}`);

    const businessOwnerId = r.business_owner_email ? userByEmail.get(r.business_owner_email.toLowerCase()) : importerId;
    if (r.business_owner_email && !businessOwnerId) errors.push(`No active user with email ${r.business_owner_email}`);
    const legalOwnerId = r.legal_owner_email ? userByEmail.get(r.legal_owner_email.toLowerCase()) : undefined;
    if (r.legal_owner_email && !legalOwnerId) errors.push(`No active user with email ${r.legal_owner_email}`);
    const legalEntityId = r.legal_entity ? entityByName.get(r.legal_entity.toLowerCase()) : undefined;
    if (r.legal_entity && !legalEntityId) errors.push(`Unknown legal entity "${r.legal_entity}"`);

    const ref = r.reference_number || undefined;
    if (ref) {
      if (takenRefs.has(ref)) errors.push(`Reference number ${ref} is already in use`);
      else if (seenRefs.has(ref)) errors.push(`Reference number ${ref} appears more than once in this file`);
      seenRefs.add(ref);
    }

    const candidate = {
      title,
      referenceNumber: ref,
      contractTypeId: contractTypeId ?? 1,
      partyId: partyId ?? 1,
      legalEntityId: legalEntityId ?? null,
      businessOwnerId: businessOwnerId ?? importerId,
      legalOwnerId: legalOwnerId ?? null,
      startDate: r.start_date || null,
      endDate: r.end_date || null,
      executedDate: r.executed_date || null,
      value: num(r.value, 'value', errors) ?? null,
      currency: r.currency || 'USD',
      description: r.description || null,
      tags: (r.tags ?? '').split(/[;,]/).map((t) => t.trim()).filter(Boolean),
      autoRenew: yesNo(r.auto_renew, 'auto_renew', errors),
      renewalTermMonths: num(r.renewal_term_months, 'renewal_term_months', errors, true) ?? null,
      noticePeriodDays: num(r.notice_period_days, 'notice_period_days', errors, true) ?? null,
    };
    const restricted = yesNo(r.restricted, 'restricted', errors);

    const parsed = createContractSchema.safeParse(candidate);
    if (!parsed.success) {
      for (const issue of parsed.error.issues) {
        const field = String(issue.path[0] ?? '');
        const column = field.replace(/[A-Z]/g, (c) => `_${c.toLowerCase()}`);
        errors.push(`${column}: ${issue.message}`);
      }
    } else {
      if (!datesInOrder(parsed.data.startDate, parsed.data.endDate)) errors.push('end_date is before start_date');
      if (parsed.data.autoRenew && !parsed.data.renewalTermMonths) errors.push('renewal_term_months is required when auto_renew is yes');
    }

    let fileKey: string | null = null;
    if (r.file_name) {
      fileKey = path.basename(r.file_name.replace(/\\/g, '/')).toLowerCase();
      if (!zip) errors.push(`file_name is set (${r.file_name}) but no ZIP was uploaded`);
      else if (!zip.entries.has(fileKey)) errors.push(`File "${r.file_name}" is not in the ZIP`);
      else if (usedFiles.has(fileKey)) warnings.push(`File "${r.file_name}" is also attached to an earlier row`);
      usedFiles.add(fileKey);
    }
    if (['signed', 'active', 'expired', 'terminated'].includes(status)) {
      if (!r.executed_date) warnings.push('No executed_date for a signed contract');
      if (!fileKey) warnings.push('No executed copy attached');
    }
    if (['signed', 'active'].includes(status) && candidate.endDate && candidate.endDate < new Date().toISOString().slice(0, 10) && !candidate.autoRenew) {
      warnings.push('end_date has passed; the contract will be marked expired by the nightly job');
    }

    rows.push({
      result: { row: rowNo, status: errors.length ? 'error' : 'ok', title, referenceNumber: ref, counterparty: partyName, partyAction, fileName: r.file_name || undefined, errors, warnings },
      body: parsed.success ? parsed.data : (candidate as never),
      status,
      partyName,
      partyId,
      restricted,
      fileKey,
    });
  });

  return { rows, zip };
}

export async function previewImport(input: ImportInput, importerId: number) {
  const { rows, zip } = await prepare(input, importerId);
  const results = rows.map((r) => r.result);
  const referenced = new Set(rows.map((r) => r.fileKey).filter(Boolean));
  return {
    totalRows: results.length,
    validRows: results.filter((r) => r.status === 'ok').length,
    errorRows: results.filter((r) => r.status === 'error').length,
    // One entry per counterparty that will be created; "Acme Ltd" and "ACME" are the same one.
    newCounterparties: [...new Map(rows.filter((r) => r.result.status === 'ok' && r.result.partyAction === 'create').map((r) => [normalizeName(r.partyName), r.partyName] as const).reverse()).values()].reverse(),
    unusedZipFiles: zip ? zip.names.filter((n) => !referenced.has(n)) : [],
    rows: results,
  };
}

// ---------- import ----------

interface Importer {
  id: number;
  email: string;
  role: string;
}

/**
 * Imports every valid row. Each row is its own transaction, so a failure on one row (for example a
 * rejected file) does not undo the others. The full per-row report is stored with the job.
 */
export async function runImport(input: ImportInput, importer: Importer, fileName: string, ip: string | null) {
  const { rows, zip } = await prepare(input, importer.id);
  const createdParties = new Map<string, number>(); // normalised name -> id, so a new party is created once
  let imported = 0;
  let filesAttached = 0;

  for (const r of rows) {
    if (r.result.status === 'error') continue;
    let storedKey: string | null = null;
    try {
      // Unpack, check and scan the file before touching the database.
      let file: { buffer: Buffer; mime: string; safeName: string } | null = null;
      if (r.fileKey && zip) {
        const entry = zip.entries.get(r.fileKey)!;
        let buffer: Buffer;
        try {
          buffer = unpack(entry);
        } catch (e) {
          throw new Error(`File ${path.basename(entry.entryName)} ${(e as Error).message}`);
        }
        const { mime, safeName } = validateFile(path.basename(entry.entryName), buffer);
        await scanBuffer(buffer);
        file = { buffer, mime, safeName };
        storedKey = await storage.save(buffer);
      }

      const contractId = await db.transaction(async (trx) => {
        const norm = normalizeName(r.partyName);
        let partyId = r.partyId ?? createdParties.get(norm) ?? null;
        if (!partyId) {
          [partyId] = await trx('parties').insert({ name: r.partyName, name_normalized: norm, created_by: importer.id });
          await writeAudit(trx, { userId: importer.id, userEmail: importer.email, action: 'party.create', entityType: 'party', entityId: partyId!, details: { name: r.partyName, via: 'import' }, ip });
        }

        const b = r.body;
        const [id] = await trx('contracts').insert({
          reference_number: b.referenceNumber ?? `TMP-${crypto.randomUUID()}`,
          title: b.title,
          contract_type_id: b.contractTypeId,
          status: r.status,
          status_changed_at: new Date(),
          party_id: partyId,
          legal_entity_id: b.legalEntityId ?? null,
          business_owner_id: b.businessOwnerId ?? importer.id,
          legal_owner_id: b.legalOwnerId ?? null,
          start_date: b.startDate ?? null,
          end_date: b.endDate ?? null,
          executed_date: b.executedDate ?? null,
          value: b.value ?? null,
          currency: b.currency,
          description: b.description ?? null,
          auto_renew: b.autoRenew,
          renewal_term_months: b.renewalTermMonths ?? null,
          notice_period_days: b.noticePeriodDays ?? null,
          notice_deadline: computeNoticeDeadline(b.endDate, b.noticePeriodDays),
          is_restricted: r.restricted,
          created_by: importer.id,
        });
        if (!b.referenceNumber) {
          await trx('contracts').where({ id }).update({ reference_number: `CON-${new Date().getUTCFullYear()}-${String(id).padStart(5, '0')}` });
        }
        if (r.restricted && importer.role !== 'admin') {
          await trx('contract_access').insert({ contract_id: id, user_id: importer.id, granted_by: importer.id });
        }
        if (b.tags.length) {
          const unique = [...new Set(b.tags)];
          await trx('tags').insert(unique.map((name) => ({ name }))).onConflict('name').ignore();
          const tagRows = await trx('tags').whereIn('name', unique).select('id');
          await trx('contract_tags').insert(tagRows.map((t) => ({ contract_id: id, tag_id: t.id })));
        }
        await trx('contract_status_history').insert({ contract_id: id, from_status: null, to_status: r.status, changed_by: importer.id, comment: `Imported from ${fileName} (row ${r.result.row})` });

        let versionId: number | null = null;
        if (file && storedKey) {
          const [documentId] = await trx('documents').insert({ contract_id: id, name: file.safeName.replace(/\.[^.]+$/, ''), created_by: importer.id });
          [versionId] = await trx('document_versions').insert({
            document_id: documentId,
            contract_id: id,
            version_number: 1,
            original_name: file.safeName,
            storage_key: storedKey,
            mime_type: file.mime,
            size_bytes: file.buffer.length,
            sha256: crypto.createHash('sha256').update(file.buffer).digest('hex'),
            is_executed: !['draft', 'approved'].includes(r.status),
            uploaded_by: importer.id,
          });
          await trx('document_texts').insert({ version_id: versionId, contract_id: id, status: 'pending' });
        }

        await writeAudit(trx, {
          userId: importer.id,
          userEmail: importer.email,
          action: 'contract.import',
          entityType: 'contract',
          entityId: id,
          details: { fileName, row: r.result.row, status: r.status, attached: file?.safeName },
          ip,
        });
        return { id: id as number, versionId, partyId: partyId!, norm };
      });
      // Remember a newly created counterparty only once its transaction has committed.
      if (!r.partyId) createdParties.set(contractId.norm, contractId.partyId);

      if (contractId.versionId) {
        filesAttached++;
        await extractAfterUpload(contractId.versionId);
      }
      r.result.status = 'imported';
      r.result.contractId = contractId.id;
      imported++;
    } catch (e) {
      if (storedKey) await storage.remove(storedKey).catch(() => undefined);
      r.result.status = 'failed';
      const err = e as { code?: string; message?: string };
      r.result.errors.push(err.code === 'ER_DUP_ENTRY' ? 'Reference number is already in use' : (err.message ?? 'Unexpected error'));
    }
  }

  const report = rows.map((r) => r.result);
  const failed = report.filter((r) => r.status !== 'imported').length;
  const [jobId] = await db('import_jobs').insert({
    created_by: importer.id,
    file_name: fileName,
    total_rows: report.length,
    imported_rows: imported,
    failed_rows: failed,
    files_attached: filesAttached,
    report: JSON.stringify(report),
  });
  await writeAudit(db, { userId: importer.id, userEmail: importer.email, action: 'import.run', entityType: 'import', entityId: jobId, details: { fileName, total: report.length, imported, failed, filesAttached }, ip });

  return { id: jobId as number, totalRows: report.length, importedRows: imported, failedRows: failed, filesAttached, rows: report };
}
