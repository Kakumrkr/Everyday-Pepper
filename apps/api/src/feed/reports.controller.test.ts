import 'reflect-metadata';
import type { IncomingHttpHeaders, Server } from 'node:http';
import {
  ApiErrorSchema,
  TenantIdSchema,
  UserIdSchema,
  type MembershipRole,
  type ReportNumbers,
  type ReportResponse,
} from '@pepper/contracts';
import { ForbiddenError } from '@pepper/core';
import { DATABASE } from '@pepper/runtime';
import { Global, Module, type INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { TenancyService } from '../account/tenancy.service.js';
import { AuthModule } from '../auth/auth.module.js';
import { AuthService, type AuthSession } from '../auth/auth.service.js';
import { FeedModule } from './feed.module.js';
import { ReportsService } from './reports.controller.js';

// `/v1/reports` (S73, ADR-0078; AC-X-277): the period from the query, the answer parsed on the
// way out, staff refused, the business the session's.

const ORIGIN = 'http://localhost:3000';
const TENANT = TenantIdSchema.parse('0199f0a4-7c1e-7d2a-9b3c-4d5e6f708192');
const USER = UserIdSchema.parse('0199f0a4-7c1e-7d2a-9b3c-4d5e6f708193');
const NUMBERS: ReportNumbers = {
  revenue: { cents: 182_000, visits: 41, unpriced: 1 },
  noShows: { part: 3, of: 44 },
  rebooked: { part: 18, of: 25 },
  topServices: [
    {
      serviceId: '0199f0a4-7c1e-7d2a-9b3c-4d5e6f708194' as never,
      name: 'Haircut',
      visits: 22,
      cents: 99_000,
    },
  ],
  pepperFilled: { cents: 54_000, visits: 9 },
  released: { released: 2, refilled: 1 },
  confirmAsk: null,
  textsHandled: { part: 7, of: 12 },
};
const REPORT: ReportResponse = {
  days: 30,
  from: '2026-10-06T15:00:00.000Z' as never,
  to: '2026-11-05T15:00:00.000Z' as never,
  current: NUMBERS,
  previous: NUMBERS,
};

class FakeAuth extends AuthService {
  session: AuthSession = {
    id: 'session-1',
    user: { id: USER, name: 'Ana', email: 'ana@example.test', twoFactorEnabled: true },
    activeTenantId: TENANT,
  };
  readonly setActiveTenant = vi.fn(() => Promise.resolve());
  handle = vi.fn(() => Promise.resolve());
  getSession(headers: IncomingHttpHeaders): Promise<AuthSession | null> {
    return Promise.resolve(headers.cookie === 'signed-in' ? this.session : null);
  }
}

let role: MembershipRole = 'owner';
const tenancy = { roleIn: vi.fn(() => Promise.resolve(role)) };
const reports = {
  get: vi.fn<(tenant: unknown, days: number) => Promise<ReportResponse>>(() =>
    Promise.resolve(REPORT),
  ),
};

@Global()
@Module({ providers: [{ provide: DATABASE, useValue: { db: {} } }], exports: [DATABASE] })
class FakeConnectionsModule {}

let app: INestApplication;
let server: Server;

beforeAll(async () => {
  const moduleRef = await Test.createTestingModule({
    imports: [
      FakeConnectionsModule,
      AuthModule.forRoot({ baseUrl: ORIGIN, secret: 'x'.repeat(32) }),
      FeedModule,
    ],
  })
    .overrideProvider(AuthService)
    .useValue(new FakeAuth())
    .overrideProvider(TenancyService)
    .useValue(tenancy)
    .overrideProvider(ReportsService)
    .useValue(reports)
    .compile();
  app = moduleRef.createNestApplication({ logger: false });
  await app.init();
  server = app.getHttpServer() as Server;
});

afterAll(async () => {
  await app.close();
});

beforeEach(() => {
  vi.clearAllMocks();
  role = 'owner';
});

const get = (query = '') => request(server).get(`/v1/reports${query}`).set('cookie', 'signed-in');

describe('/v1/reports', () => {
  it.each<MembershipRole>(['owner', 'manager'])('a(n) %s reads the numbers', async (r) => {
    role = r;
    expect((await get().expect(200)).body).toEqual(REPORT);
    // 30 days when none is asked for; the business is the session's.
    expect(reports.get).toHaveBeenCalledWith({ tenantId: TENANT, userId: USER, role: r }, 30);
  });

  it('reads 7 or 90 days, and refuses any other period or a business in the query', async () => {
    await get('?days=7').expect(200);
    expect(reports.get).toHaveBeenLastCalledWith(expect.anything(), 7);
    await get('?days=90').expect(200);
    expect(reports.get).toHaveBeenLastCalledWith(expect.anything(), 90);
    reports.get.mockClear();
    await get('?days=365').expect(400);
    await get(`?days=30&tenantId=${TENANT}`).expect(400);
    expect(reports.get).not.toHaveBeenCalled();
  });

  it('answers 403 for staff, before anything is read', async () => {
    role = 'staff';
    expect(ApiErrorSchema.parse((await get().expect(403)).body).code).toBe('forbidden');
    expect(reports.get).not.toHaveBeenCalled();
  });

  it('answers 403 when the domain refuses', async () => {
    reports.get.mockRejectedValueOnce(new ForbiddenError('reports.read'));
    expect(ApiErrorSchema.parse((await get().expect(403)).body).code).toBe('forbidden');
  });

  it('needs a session', async () => {
    await request(server).get('/v1/reports').expect(401);
    expect(reports.get).not.toHaveBeenCalled();
  });

  it('lets nothing outside the contract leave', async () => {
    reports.get.mockResolvedValueOnce({
      ...REPORT,
      current: { ...NUMBERS, clientNames: ['Sam Diaz'] },
    } as never);
    const body = (await get().expect(200)).body as ReportResponse;
    expect(body.current).not.toHaveProperty('clientNames');
  });
});
