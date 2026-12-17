import path from 'node:path';
import { badRequest } from '../../lib/errors';

interface FileKind {
  mime: string;
  /** Leading bytes the file must start with. */
  magic: number[];
}

const KINDS: Record<string, FileKind> = {
  '.pdf': { mime: 'application/pdf', magic: [0x25, 0x50, 0x44, 0x46] }, // %PDF
  '.docx': {
    mime: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    magic: [0x50, 0x4b, 0x03, 0x04], // zip container
  },
  '.doc': { mime: 'application/msword', magic: [0xd0, 0xcf, 0x11, 0xe0] }, // OLE2
};

export const ALLOWED_EXTENSIONS = Object.keys(KINDS);

/** Strip path parts and control characters from a client-supplied filename. */
export function sanitizeFilename(name: string): string {
  const base = path.basename(name.replace(/\\/g, '/'));
  // eslint-disable-next-line no-control-regex
  const cleaned = base.replace(/[\u0000-\u001f\u007f<>:"|?*]/g, '_').trim();
  return (cleaned || 'document').slice(0, 200);
}

/** Checks extension against the allow-list and the file's real leading bytes. Returns the MIME type to store. */
export function validateFile(originalName: string, buffer: Buffer): { mime: string; safeName: string } {
  const safeName = sanitizeFilename(originalName);
  const ext = path.extname(safeName).toLowerCase();
  const kind = KINDS[ext];
  if (!kind) throw badRequest(`Unsupported file type. Allowed: ${ALLOWED_EXTENSIONS.join(', ')}`);
  if (buffer.length === 0) throw badRequest('The file is empty');
  if (!kind.magic.every((b, i) => buffer[i] === b)) {
    throw badRequest('The file content does not match its extension');
  }
  return { mime: kind.mime, safeName };
}
