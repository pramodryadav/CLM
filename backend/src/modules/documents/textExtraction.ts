import type { Readable } from 'node:stream';
import mammoth from 'mammoth';
import { PDFParse } from 'pdf-parse';
import { logger } from '../../config/logger';
import { db } from '../../db/knex';
import { storage } from '../../storage/storage';

/** Searchable text is capped so one huge document cannot bloat the index (MEDIUMTEXT holds 16 MB). */
const MAX_CHARS = 2_000_000;
const MAX_ATTEMPTS = 3;
const TIMEOUT_MS = 60_000;

async function readAll(stream: Readable): Promise<Buffer> {
  const chunks: Buffer[] = [];
  for await (const chunk of stream) chunks.push(chunk as Buffer);
  return Buffer.concat(chunks);
}

const tidy = (s: string) => s.replace(/\u0000/g, '').replace(/[ \t]+/g, ' ').replace(/\n{3,}/g, '\n\n').trim().slice(0, MAX_CHARS);

function withTimeout<T>(p: Promise<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    const t = setTimeout(() => reject(new Error('Text extraction timed out')), TIMEOUT_MS);
    p.then(
      (v) => {
        clearTimeout(t);
        resolve(v);
      },
      (e) => {
        clearTimeout(t);
        reject(e);
      },
    );
  });
}

/**
 * Text layer only. Scanned PDFs (images without text) give no text and are marked "no_text":
 * OCR is not part of the MVP.
 */
export async function extractText(mime: string, buffer: Buffer): Promise<string | null> {
  if (mime === 'application/pdf') {
    const parser = new PDFParse({ data: new Uint8Array(buffer) });
    try {
      // pdf-parse adds a "-- 1 of 3 --" line per page; drop those so a scanned PDF comes out empty.
      return tidy(((await withTimeout(parser.getText())).text ?? '').replace(/^-- \d+ of \d+ --$/gm, ''));
    } finally {
      await parser.destroy().catch(() => undefined);
    }
  }
  if (mime === 'application/vnd.openxmlformats-officedocument.wordprocessingml.document') {
    return tidy((await withTimeout(mammoth.extractRawText({ buffer }))).value ?? '');
  }
  return null; // legacy .doc is stored and versioned but not indexed
}

export async function processVersion(versionId: number): Promise<void> {
  const v = await db('document_versions as v')
    .join('document_texts as t', 't.version_id', 'v.id')
    .where('v.id', versionId)
    .first('v.id', 'v.storage_key', 'v.mime_type', 't.attempts', 't.status');
  if (!v || v.status !== 'pending') return;
  await db('document_texts').where({ version_id: versionId }).increment('attempts', 1);

  try {
    const text = await extractText(v.mimeType, await readAll(storage.open(v.storageKey)));
    const status = text === null ? 'unsupported' : text.length ? 'done' : 'no_text';
    await db('document_texts').where({ version_id: versionId }).update({ status, content: text || null });
  } catch (err) {
    const failed = v.attempts + 1 >= MAX_ATTEMPTS;
    logger.warn({ versionId, err: (err as Error).message, final: failed }, 'Document text extraction failed');
    if (failed) await db('document_texts').where({ version_id: versionId }).update({ status: 'failed' });
  }
}

/** Processes versions still waiting for extraction, oldest first. Also picks up work lost to a restart. */
export async function processPendingTexts(limit = 20): Promise<{ processed: number }> {
  const rows = await db('document_texts').where({ status: 'pending' }).where('attempts', '<', MAX_ATTEMPTS).orderBy('version_id').limit(limit).select('version_id');
  for (const r of rows) await processVersion(r.versionId);
  return { processed: rows.length };
}

/** Starts extraction for a new upload without making the upload wait for it. */
export function extractInBackground(versionId: number) {
  setImmediate(() => {
    processVersion(versionId).catch((err) => logger.error({ versionId, err }, 'Background extraction crashed'));
  });
}
