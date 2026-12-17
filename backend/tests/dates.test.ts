import { describe, expect, it } from 'vitest';
import { addDays, addMonths, computeNoticeDeadline, diffDays, isValidTimeZone, todayInTz } from '../src/lib/dates';

describe('date helpers', () => {
  it('adds days and months without drifting across month ends or leap years', () => {
    expect(addDays('2027-03-01', -1)).toBe('2027-02-28');
    expect(addDays('2028-03-01', -1)).toBe('2028-02-29');
    expect(addMonths('2027-01-31', 1)).toBe('2027-02-28');
    expect(addMonths('2028-01-31', 1)).toBe('2028-02-29');
    expect(addMonths('2027-11-15', 3)).toBe('2028-02-15');
    expect(addMonths('2027-05-31', 12)).toBe('2028-05-31');
  });

  it('counts days between dates', () => {
    expect(diffDays('2027-01-01', '2027-01-31')).toBe(30);
    expect(diffDays('2027-01-31', '2027-01-01')).toBe(-30);
    expect(diffDays('2027-03-13', '2027-03-15')).toBe(2); // across a DST change
  });

  it('derives the notice deadline from the end date', () => {
    expect(computeNoticeDeadline('2027-12-31', 60)).toBe('2027-11-01');
    expect(computeNoticeDeadline('2027-12-31', 0)).toBe('2027-12-31');
    expect(computeNoticeDeadline(null, 30)).toBeNull();
    expect(computeNoticeDeadline('2027-12-31', null)).toBeNull();
  });

  it('works out today in the organisation time zone', () => {
    const instant = new Date('2027-06-30T23:30:00Z');
    expect(todayInTz('UTC', instant)).toBe('2027-06-30');
    expect(todayInTz('Pacific/Kiritimati', instant)).toBe('2027-07-01'); // UTC+14
    expect(todayInTz('America/Los_Angeles', instant)).toBe('2027-06-30');
    expect(isValidTimeZone('Europe/Berlin')).toBe(true);
    expect(isValidTimeZone('Mars/Olympus')).toBe(false);
  });
});
