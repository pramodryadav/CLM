import crypto from 'node:crypto';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { Readable } from 'node:stream';
import { env } from '../config/env';
import { db } from '../db/knex';

/** All file access goes through this interface so an S3 adapter can replace local disk later. */
export interface FileStorage {
  save(buffer: Buffer): Promise<string>; // returns the storage key
  open(key: string): Readable;
  remove(key: string): Promise<void>;
}

export class LocalStorage implements FileStorage {
  private root: string;

  constructor(root: string) {
    this.root = path.resolve(root);
  }

  private resolve(key: string): string {
    const full = path.resolve(this.root, key);
    if (!full.startsWith(this.root + path.sep)) throw new Error('Invalid storage key');
    return full;
  }

  async save(buffer: Buffer): Promise<string> {
    const now = new Date();
    const key = `${now.getUTCFullYear()}/${String(now.getUTCMonth() + 1).padStart(2, '0')}/${crypto.randomUUID()}`;
    const full = this.resolve(key);
    await fsp.mkdir(path.dirname(full), { recursive: true });
    await fsp.writeFile(full, buffer, { flag: 'wx', mode: 0o640 });
    return key;
  }

  open(key: string): Readable {
    return fs.createReadStream(this.resolve(key));
  }

  async remove(key: string): Promise<void> {
    await fsp.rm(this.resolve(key), { force: true });
  }
}

/**
 * Keeps file contents in the database (table file_blobs). For hosts without a lasting disk, such as
 * Vercel. Suited to a demo with small files; use disk or object storage for real volumes.
 */
export class DatabaseStorage implements FileStorage {
  async save(buffer: Buffer): Promise<string> {
    const key = `db/${crypto.randomUUID()}`;
    await db('file_blobs').insert({ storage_key: key, data: buffer, size_bytes: buffer.length });
    return key;
  }

  open(key: string): Readable {
    // The row is read when the stream starts; a missing file surfaces as a stream error, like a missing file on disk.
    return Readable.from(
      (async function* () {
        const row = await db('file_blobs').where({ storage_key: key }).first('data');
        if (!row) throw Object.assign(new Error(`No stored file for key ${key}`), { code: 'ENOENT' });
        yield row.data as Buffer;
      })(),
    );
  }

  async remove(key: string): Promise<void> {
    await db('file_blobs').where({ storage_key: key }).delete();
  }
}

export const storage: FileStorage = env.STORAGE_DRIVER === 'database' ? new DatabaseStorage() : new LocalStorage(env.STORAGE_DIR);
