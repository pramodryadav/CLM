import { Router, type Request } from 'express';
import multer from 'multer';
import { z } from 'zod';
import { db } from '../../db/knex';
import { sendCsv, toCsv } from '../../lib/csv';
import { badRequest, notFound } from '../../lib/errors';
import { idParam, pageQuery, pageResult, parse } from '../../lib/http';
import { authenticate, requirePermission } from '../../middleware/auth';
import { COLUMNS, previewImport, runImport, type RowResult } from './imports.service';

export const importsRouter = Router();
importsRouter.use(authenticate, requirePermission('contract:import'));

const MAX_CSV_MB = 5;
const MAX_ZIP_MB = 200;

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: MAX_ZIP_MB * 1024 * 1024, files: 2, fields: 5 },
}).fields([
  { name: 'csv', maxCount: 1 },
  { name: 'zip', maxCount: 1 },
]);

function inputFrom(req: Request) {
  const files = (req.files ?? {}) as Record<string, Express.Multer.File[]>;
  const csv = files.csv?.[0];
  const zip = files.zip?.[0];
  if (!csv) throw badRequest('Attach the CSV file in the "csv" field.');
  if (csv.size > MAX_CSV_MB * 1024 * 1024) throw badRequest(`The CSV file is larger than ${MAX_CSV_MB} MB.`);
  if (!/\.csv$/i.test(csv.originalname)) throw badRequest('The contract list must be a .csv file.');
  if (zip && (!/\.zip$/i.test(zip.originalname) || zip.buffer.subarray(0, 4).compare(Buffer.from([0x50, 0x4b, 0x03, 0x04])) !== 0)) {
    throw badRequest('The documents file must be a .zip archive.');
  }
  const { createMissingParties } = parse(z.object({ createMissingParties: z.enum(['true', 'false']).default('true') }), req.body ?? {});
  return { input: { csv: csv.buffer, zip: zip?.buffer, createMissingParties: createMissingParties === 'true' }, fileName: csv.originalname.slice(0, 200) };
}

importsRouter.get('/template.csv', (_req, res) => {
  const header = COLUMNS.map((c) => (c.required ? `${c.name}*` : c.name));
  const example = ['Master services agreement', 'MSA', 'Acme Industries Inc.', '', 'active', '2026-01-01', '2027-12-31', '2025-12-15', '120000', 'USD', 'yes', '12', '60', '', '', '', 'vendor;it', 'Hosting and support', 'no', 'acme-msa.pdf'];
  sendCsv(res, 'contract-import-template.csv', toCsv(header.map((h, i) => ({ key: String(i), header: h })), [Object.fromEntries(example.map((v, i) => [String(i), v]))]));
});

importsRouter.get('/columns', (_req, res) => {
  res.json({ columns: COLUMNS });
});

importsRouter.post('/preview', upload, async (req, res) => {
  const { input } = inputFrom(req);
  res.json(await previewImport(input, req.user!.id));
});

importsRouter.post('/', upload, async (req, res) => {
  const { input, fileName } = inputFrom(req);
  res.status(201).json(await runImport(input, req.user!, fileName, req.ip ?? null));
});

importsRouter.get('/', async (req, res) => {
  const { page, pageSize } = parse(pageQuery, req.query);
  const [{ total }] = await db('import_jobs').count({ total: '*' });
  const items = await db('import_jobs as j')
    .join('users as u', 'u.id', 'j.created_by')
    .orderBy('j.id', 'desc')
    .limit(pageSize)
    .offset((page - 1) * pageSize)
    .select('j.id', 'j.file_name', 'j.total_rows', 'j.imported_rows', 'j.failed_rows', 'j.files_attached', 'j.created_at', 'u.name as created_by_name');
  res.json(pageResult(items, Number(total), page, pageSize));
});

importsRouter.get('/:id/report.csv', async (req, res) => {
  const id = idParam(req);
  const job = await db('import_jobs').where({ id }).first();
  if (!job) throw notFound('Import');
  const rows = (job.report as RowResult[]).map((r) => ({ ...r, errors: r.errors.join('; '), warnings: r.warnings.join('; ') }));
  sendCsv(
    res,
    `import-${id}-report.csv`,
    toCsv(
      [
        { key: 'row', header: 'Row' },
        { key: 'status', header: 'Result' },
        { key: 'title', header: 'Title' },
        { key: 'counterparty', header: 'Counterparty' },
        { key: 'referenceNumber', header: 'Reference' },
        { key: 'contractId', header: 'Contract ID' },
        { key: 'fileName', header: 'File' },
        { key: 'errors', header: 'Errors' },
        { key: 'warnings', header: 'Warnings' },
      ],
      rows,
    ),
  );
});
