import {
  ReportQuerySchema,
  ReportResponseSchema,
  type ReportDays,
  type ReportResponse,
} from '@pepper/contracts';
import { readReportIn } from '@pepper/appointments';
import type { TenantContext } from '@pepper/core';
import { withTenant, type Database } from '@pepper/db';
import { currentRequestContext, DATABASE } from '@pepper/runtime';
import { Controller, Get, Inject, Injectable, Query, UseGuards } from '@nestjs/common';
import { CurrentTenant, RequirePermission, TenantGuard } from '../auth/guards.js';
import { answering } from '../http/domain-errors.js';
import { parseBody } from '../http/zod-body.js';

/** The reports read for a request (S73, ADR-0078). */
@Injectable()
export class ReportsService {
  private readonly db: Database;

  constructor(@Inject(DATABASE) database: { db: Database }) {
    this.db = database.db;
  }

  get(tenant: TenantContext, days: ReportDays): Promise<ReportResponse> {
    return withTenant(this.db, tenant.tenantId, (tx) =>
      readReportIn(tx, { context: tenant, requestId: currentRequestContext()?.requestId }, days),
    );
  }
}

/**
 * Reports, `/v1/reports?days=7|30|90` (S73, ADR-0078; AC-X-269…277): the period's numbers and
 * the period before's. Owners and managers only (403 `forbidden` for staff); 400 for any other
 * period. The business is the session's, never the query's.
 */
@Controller('v1/reports')
@UseGuards(TenantGuard)
export class ReportsController {
  constructor(private readonly reports: ReportsService) {}

  @Get()
  @RequirePermission('reports.read')
  async get(
    @CurrentTenant() tenant: TenantContext,
    @Query() query: unknown,
  ): Promise<ReportResponse> {
    const { days } = parseBody(ReportQuerySchema, query);
    return ReportResponseSchema.parse(await answering(() => this.reports.get(tenant, days)));
  }
}
