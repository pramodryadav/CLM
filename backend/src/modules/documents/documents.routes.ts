import crypto from 'node:crypto';
import { Router } from 'express';
import multer from 'multer';
import { z } from 'zod';
import { env } from '../../config/env';
import { db } from '../../db/knex';
import { badRequest, conflict, forbidden, notFound } from '../../lib/errors';
import { idParam, parse } from '../../lib/http';
import { canModifyContract } from '../../lib/permissions';
import { authenticate, requirePermission } from '../../middleware/auth';
import { scanBuffer } from '../../storage/scanner';
import { storage } from '../../storage/storage';
import { auditFor, writeAudit } from '../audit/audit.service';
import { getVisibleContract } from '../contracts/visibility';
import { validateFile } from './fileValidation';
import { extractAfterUpload } from './textExtraction';

export const documentsRouter = Router();
documentsRouter.use(authenticate);

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: env.MAX_UPLOAD_MB * 1024 * 1024, files: 1, fields: 5 },
});

/** Documents with their versions, newest first. Caller must have already checked contract visibility. */
export async function loadDocuments(contractId: number) {
  const docs = await db('documents').where({ contract_id: contractId }).orderBy('id').select('id', 'name', 'created_at');
  if (!docs.length) return [];
  const versions = await db('document_versions')
    .join('users as u', 'u.id', 'document_versions.uploaded_by')
    .leftJoin('document_texts as dt', 'dt.version_id', 'document_versions.id')
    .whereIn('document_id', docs.map((d) => d.id))
    .orderBy('version_number', 'desc')
    .select(
      'document_versions.id',
      'document_versions.document_id',
      'document_versions.version_number',
      'document_versions.original_name',
      'document_versions.mime_type',
      'document_versions.size_bytes',
      'document_versions.is_executed',
      'document_versions.created_at',
      'u.name as uploaded_by_name',
      'dt.status as text_status',
    );
  return docs.map((d) => ({ ...d, versions: versions.filter((v) => v.documentId === d.id) }));
}

documentsRouter.post(
  '/contracts/:id/documents',
  requirePermission('document:upload'),
  upload.single('file'),
  async (req, res) => {
    const contractId = idParam(req);
    const contract = await getVisibleContract(req.user!, contractId);
    if (!canModifyContract(req.user!, contract)) throw forbidden();
    // A contract under review is frozen so approvers decide on exactly what they were shown.
    if (contract.status === 'in_review') throw conflict('This contract is under review. Cancel the approval before changing its documents.');
    // After approval a new version is how a change is made, and that is a legal/admin action.
    if (contract.status !== 'draft' && req.user!.role !== 'admin' && req.user!.role !== 'legal') {
      throw forbidden('Only legal or an administrator can add document versions after approval');
    }
    if (!req.file) throw badRequest('Attach a file in the "file" field');

    const fields = parse(
      z.object({
        documentId: z.coerce.number().int().positive().optional(),
        name: z.string().trim().min(1).max(255).optional(),
      }),
      { documentId: req.body?.documentId || undefined, name: req.body?.name || undefined },
    );

    const { mime, safeName } = validateFile(req.file.originalname, req.file.buffer);
    await scanBuffer(req.file.buffer);

    const sha256 = crypto.createHash('sha256').update(req.file.buffer).digest('hex');
    const key = await storage.save(req.file.buffer);

    let result: { documentId: number | undefined; versionId: number; versionNumber: number };
    try {
      result = await db.transaction(async (trx) => {
        let documentId = fields.documentId;
        let documentName: string;
        if (documentId) {
          const doc = await trx('documents').where({ id: documentId, contract_id: contractId }).forUpdate().first();
          if (!doc) throw notFound('Document');
          documentName = doc.name;
        } else {
          documentName = fields.name ?? safeName.replace(/\.[^.]+$/, '');
          [documentId] = await trx('documents').insert({ contract_id: contractId, name: documentName, created_by: req.user!.id });
        }

        const last = await trx('document_versions').where({ document_id: documentId }).max({ n: 'version_number' }).first();
        const versionNumber = Number(last?.n ?? 0) + 1;

        const [versionId] = await trx('document_versions').insert({
          document_id: documentId,
          contract_id: contractId,
          version_number: versionNumber,
          original_name: safeName,
          storage_key: key,
          mime_type: mime,
          size_bytes: req.file!.size,
          sha256,
          uploaded_by: req.user!.id,
        });
        await trx('document_texts').insert({ version_id: versionId, contract_id: contractId, status: 'pending' });

        await writeAudit(
          trx,
          auditFor(req, {
            action: 'document.upload',
            entityType: 'contract',
            entityId: contractId,
            details: { documentId, documentName, versionId, versionNumber, fileName: safeName, sizeBytes: req.file!.size, sha256 },
          }),
        );
        return { documentId, versionId, versionNumber };
      });
    } catch (e) {
      await storage.remove(key); // do not leave an orphan file when the database write fails
      throw e;
    }
    await extractAfterUpload(result.versionId);
    res.status(201).json(result);
  },
);

async function loadVersion(req: Parameters<typeof idParam>[0], versionId: number) {
  const version = await db('document_versions').where({ id: versionId }).first();
  if (!version) throw notFound('Document version');
  const contract = await getVisibleContract(req.user!, version.contractId);
  return { version, contract };
}

documentsRouter.get('/document-versions/:versionId/download', async (req, res) => {
  const { version } = await loadVersion(req, idParam(req, 'versionId'));

  await writeAudit(
    db,
    auditFor(req, {
      action: 'document.download',
      entityType: 'contract',
      entityId: version.contractId,
      details: { versionId: version.id, fileName: version.originalName },
    }),
  );

  const stream = storage.open(version.storageKey);
  stream.on('error', () => {
    if (!res.headersSent) res.status(404).json({ error: { code: 'NOT_FOUND', message: 'File is missing from storage' } });
    else res.destroy();
  });
  res.setHeader('Content-Type', version.mimeType);
  res.setHeader('Content-Length', String(version.sizeBytes));
  res.setHeader('Content-Disposition', `attachment; filename*=UTF-8''${encodeURIComponent(version.originalName)}`);
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Cache-Control', 'private, no-store');
  stream.pipe(res);
});

documentsRouter.put('/document-versions/:versionId/executed', requirePermission('document:markExecuted'), async (req, res) => {
  const { version } = await loadVersion(req, idParam(req, 'versionId'));
  await db.transaction(async (trx) => {
    await trx('document_versions').where({ contract_id: version.contractId }).update({ is_executed: false });
    await trx('document_versions').where({ id: version.id }).update({ is_executed: true });
    await writeAudit(
      trx,
      auditFor(req, {
        action: 'document.mark_executed',
        entityType: 'contract',
        entityId: version.contractId,
        details: { versionId: version.id, fileName: version.originalName },
      }),
    );
  });
  res.json({ versionId: version.id, isExecuted: true });
});

documentsRouter.delete('/document-versions/:versionId/executed', requirePermission('document:markExecuted'), async (req, res) => {
  const { version } = await loadVersion(req, idParam(req, 'versionId'));
  await db.transaction(async (trx) => {
    await trx('document_versions').where({ id: version.id }).update({ is_executed: false });
    await writeAudit(
      trx,
      auditFor(req, {
        action: 'document.unmark_executed',
        entityType: 'contract',
        entityId: version.contractId,
        details: { versionId: version.id },
      }),
    );
  });
  res.status(204).end();
});
