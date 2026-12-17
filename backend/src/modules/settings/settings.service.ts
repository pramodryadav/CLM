import { db, type DbExecutor } from '../../db/knex';

export interface AppSettings {
  timezone: string;
  reminderIntervalsDays: number[];
  approvalReminderAfterHours: number;
  approvalEscalateAfterHours: number;
  allowSelfApproval: boolean;
}

export const DEFAULT_SETTINGS: AppSettings = {
  timezone: 'UTC',
  reminderIntervalsDays: [90, 60, 30, 7],
  approvalReminderAfterHours: 24,
  approvalEscalateAfterHours: 72,
  allowSelfApproval: false,
};

export async function getSettings(exec: DbExecutor = db): Promise<AppSettings> {
  const rows = await exec('settings').select('key', 'value');
  const merged: Record<string, unknown> = { ...DEFAULT_SETTINGS };
  for (const r of rows) if (r.key in DEFAULT_SETTINGS) merged[r.key] = r.value;
  return merged as unknown as AppSettings;
}

export async function saveSettings(exec: DbExecutor, patch: Partial<AppSettings>): Promise<void> {
  for (const [key, value] of Object.entries(patch)) {
    if (value === undefined) continue;
    await exec('settings').insert({ key, value: JSON.stringify(value) }).onConflict('key').merge();
  }
}
