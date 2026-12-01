import { describe, expect, it } from 'vitest';
import { reportDays, reportsHref } from './reports';

describe('the reports period (S73, AC-X-269)', () => {
  it('reads 7, 30 or 90 from the address, else 30', () => {
    expect(reportDays(undefined)).toBe(30);
    expect(reportDays('7')).toBe(7);
    expect(reportDays('90')).toBe(90);
    expect(reportDays(['7', '90'])).toBe(7);
    for (const other of ['14', '0', 'week', '', '30.0x']) expect(reportDays(other)).toBe(30);
  });

  it('links 30 days as the plain address', () => {
    expect(reportsHref(30)).toBe('/reports');
    expect(reportsHref(7)).toBe('/reports?days=7');
    expect(reportsHref(90)).toBe('/reports?days=90');
  });
});
