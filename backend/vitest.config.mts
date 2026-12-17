import path from 'node:path';
import os from 'node:os';
import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    globalSetup: ['./tests/globalSetup.ts'],
    fileParallelism: false, // all files share one test database
    testTimeout: 20_000,
    hookTimeout: 60_000,
    env: {
      NODE_ENV: 'test',
      DB_NAME: 'clm_test',
      DB_HOST: process.env.DB_HOST ?? '127.0.0.1',
      DB_PORT: process.env.DB_PORT ?? '3307',
      DB_USER: process.env.DB_USER ?? 'clm',
      DB_PASSWORD: process.env.DB_PASSWORD ?? 'clm_pass',
      DB_ALLOW_PUBLIC_KEY_RETRIEVAL: 'true',
      JWT_SECRET: 'test-secret-test-secret-test-secret-test-secret',
      BCRYPT_ROUNDS: '4',
      STORAGE_DIR: path.join(os.tmpdir(), 'clm-test-storage'),
      CLAMAV_HOST: '',
      SMTP_HOST: '',
      SCHEDULER_ENABLED: 'false',
      ADMIN_EMAIL: 'admin@test.local',
      ADMIN_PASSWORD: 'Admin-Test-Pass-1',
    },
  },
});
