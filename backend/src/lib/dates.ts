/** Date helpers on 'YYYY-MM-DD' strings. All arithmetic is done in UTC so DST never shifts a day. */

const parts = (s: string) => {
  const [y, m, d] = s.split('-').map(Number);
  return { y, m, d };
};
const toMs = (s: string) => {
  const { y, m, d } = parts(s);
  return Date.UTC(y, m - 1, d);
};
const fromMs = (ms: number) => new Date(ms).toISOString().slice(0, 10);

export const isValidTimeZone = (tz: string) => {
  try {
    new Intl.DateTimeFormat('en-CA', { timeZone: tz });
    return true;
  } catch {
    return false;
  }
};

/** The calendar date it is right now in the given time zone. */
export function todayInTz(timeZone: string, now: Date = new Date()): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(now);
}

export const addDays = (s: string, n: number) => fromMs(toMs(s) + n * 86_400_000);

/** Whole days from a to b (positive when b is later). */
export const diffDays = (a: string, b: string) => Math.round((toMs(b) - toMs(a)) / 86_400_000);

/** Adds calendar months, clamping to the last day of the month (31 Jan + 1 month = 28/29 Feb). */
export function addMonths(s: string, n: number): string {
  const { y, m, d } = parts(s);
  const total = y * 12 + (m - 1) + n;
  const ny = Math.floor(total / 12);
  const nm = total % 12;
  const last = new Date(Date.UTC(ny, nm + 1, 0)).getUTCDate();
  return fromMs(Date.UTC(ny, nm, Math.min(d, last)));
}

/** Notice deadline = end date minus the notice period. */
export function computeNoticeDeadline(endDate: string | null | undefined, noticeDays: number | null | undefined): string | null {
  if (!endDate || noticeDays === null || noticeDays === undefined) return null;
  return addDays(endDate, -noticeDays);
}
