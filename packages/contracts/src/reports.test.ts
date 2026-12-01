import { describe, expect, it } from 'vitest';
import { REPORT_LIMITS, ReportQuerySchema, ReportShareSchema } from './reports.js';

describe('the reports query (S73, AC-X-269)', () => {
  it('reads 30 days when none is given, and 7, 30 or 90 from the query string', () => {
    expect(ReportQuerySchema.parse({})).toEqual({ days: REPORT_LIMITS.defaultDays });
    expect(ReportQuerySchema.parse({ days: '7' })).toEqual({ days: 7 });
    expect(ReportQuerySchema.parse({ days: '90' })).toEqual({ days: 90 });
  });

  it('refuses any other period, and anything else in the query', () => {
    for (const days of ['0', '14', '365', '-7', 'week', '30.5']) {
      expect(ReportQuerySchema.safeParse({ days }).success).toBe(false);
    }
    expect(ReportQuerySchema.safeParse({ days: '30', tenantId: 'x' }).success).toBe(false);
  });
});

describe('a share', () => {
  it('is never more than its whole', () => {
    expect(ReportShareSchema.safeParse({ part: 3, of: 40 }).success).toBe(true);
    expect(ReportShareSchema.safeParse({ part: 0, of: 0 }).success).toBe(true);
    expect(ReportShareSchema.safeParse({ part: 4, of: 3 }).success).toBe(false);
  });
});
