import net from 'node:net';
import { env } from '../config/env';
import { AppError } from '../lib/errors';

/**
 * Scans an upload with clamd (INSTREAM protocol). With CLAMAV_HOST unset the scan is skipped,
 * which env.ts only allows outside production. The scan fails closed: if clamd is unreachable
 * the upload is rejected.
 */
export async function scanBuffer(buffer: Buffer): Promise<void> {
  if (!env.CLAMAV_HOST) return;

  const reply = await new Promise<string>((resolve, reject) => {
    const socket = net.createConnection({ host: env.CLAMAV_HOST, port: env.CLAMAV_PORT });
    let data = '';
    socket.setTimeout(30_000, () => socket.destroy(new Error('clamd timeout')));
    socket.on('error', reject);
    socket.on('data', (c) => (data += c.toString()));
    socket.on('close', () => resolve(data));
    socket.on('connect', () => {
      socket.write('zINSTREAM\0');
      const CHUNK = 64 * 1024;
      for (let i = 0; i < buffer.length; i += CHUNK) {
        const chunk = buffer.subarray(i, i + CHUNK);
        const len = Buffer.alloc(4);
        len.writeUInt32BE(chunk.length);
        socket.write(len);
        socket.write(chunk);
      }
      socket.write(Buffer.alloc(4)); // zero-length chunk ends the stream
    });
  }).catch(() => {
    throw new AppError(503, 'SCAN_UNAVAILABLE', 'Virus scanner is unavailable. Try again later.');
  });

  if (reply.includes('FOUND')) throw new AppError(422, 'MALWARE_DETECTED', 'The file was rejected by the virus scanner');
  if (!reply.includes('OK')) throw new AppError(503, 'SCAN_UNAVAILABLE', 'Virus scan did not complete. Try again later.');
}
