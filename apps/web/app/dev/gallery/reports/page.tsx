import { ReportResponseSchema, ServiceIdSchema, type ReportNumbers } from '@pepper/contracts';
import { Reports } from '@pepper/ui';
import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { galleryEnabled } from '../../../../lib/gallery';

// Read the flag per request, so one image serves CI (on) and the pilot (off).
export const dynamic = 'force-dynamic';
export const metadata: Metadata = {
  title: 'Reports · Pepper',
  robots: { index: false, follow: false },
};

// Reports (S73, ADR-0078; AC-X-269…278) on made-up Southside Cuts numbers: a busy month with
// the holdback on, and a shop with nothing to count yet, for the screenshot tests and the
// walkthrough. Nothing here reaches the api.

const id = (n: number) =>
  ServiceIdSchema.parse(`0199f0a4-7c1e-7d2a-9b3c-4d5e6f70${String(n).padStart(4, '0')}`);

const MONTH: ReportNumbers = {
  revenue: { cents: 1_284_500, visits: 214, unpriced: 2 },
  noShows: { part: 9, of: 221 },
  rebooked: { part: 61, of: 88 },
  topServices: [
    { serviceId: id(701), name: 'Skin fade', visits: 96, cents: 432_000 },
    {
      serviceId: id(702),
      name: 'Balayage, gloss and blow-dry finish with a deep conditioning treatment',
      visits: 31,
      cents: 558_000,
    },
    { serviceId: id(703), name: 'Beard trim', visits: 31, cents: 77_500 },
  ],
  pepperFilled: { cents: 318_000, visits: 52 },
  released: { released: 6, refilled: 4 },
  confirmAsk: { asked: { part: 2, of: 34 }, heldBack: { part: 3, of: 9 }, lower: 'asked' },
  textsHandled: { part: 23, of: 31 },
};
const BEFORE: ReportNumbers = {
  ...MONTH,
  revenue: { cents: 1_190_000, visits: 201, unpriced: 0 },
  noShows: { part: 14, of: 205 },
  rebooked: { part: 55, of: 86 },
  pepperFilled: { cents: 241_500, visits: 40 },
  textsHandled: { part: 15, of: 26 },
};
const EMPTY: ReportNumbers = {
  revenue: { cents: 0, visits: 0, unpriced: 0 },
  noShows: { part: 0, of: 0 },
  rebooked: { part: 0, of: 0 },
  topServices: [],
  pepperFilled: { cents: 0, visits: 0 },
  released: { released: 0, refilled: 0 },
  confirmAsk: null,
  textsHandled: { part: 0, of: 0 },
};
const report = (current: ReportNumbers, previous: ReportNumbers) =>
  ReportResponseSchema.parse({
    days: 30,
    from: '2026-10-31T12:00:00.000Z',
    to: '2026-11-30T12:00:00.000Z',
    current,
    previous,
  });

/** Reports in each state (S73, AC-X-277, AC-X-278). */
export default function ReportsGalleryPage() {
  if (!galleryEnabled(process.env)) notFound();
  return (
    <main className="mx-auto flex max-w-2xl flex-col gap-10 p-4">
      <h1 className="m-0 type-display">Reports</h1>
      <div data-testid="gallery-reports-month" className="flex flex-col gap-6">
        <Reports report={report(MONTH, BEFORE)} emptyHref="/calendar" />
      </div>
      <div data-testid="gallery-reports-empty" className="flex flex-col gap-6">
        <Reports report={report(EMPTY, EMPTY)} emptyHref="/calendar" />
      </div>
    </main>
  );
}
