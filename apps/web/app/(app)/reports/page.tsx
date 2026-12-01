import { ReportResponseSchema, REPORT_LIMITS } from '@pepper/contracts';
import { cx, FOCUS_RING, Reports } from '@pepper/ui';
import type { Metadata } from 'next';
import Link from 'next/link';
import { redirect } from 'next/navigation';
import { ROUTES } from '../../../lib/account';
import { kitLink } from '../../_components/kit-link';
import { REPORT_PERIOD_LABEL, reportDays, reportsHref } from '../../../lib/reports';
import { currentAccount, currentBusiness, currentJson } from '../../_server/account';

export const dynamic = 'force-dynamic';
export const metadata: Metadata = { title: 'Reports · Pepper' };

/**
 * Reports (S73, ADR-0078; AC-X-269…278): the business's numbers over the last 7, 30 or 90 days
 * (30 first), each against the period before, and what Pepper did. Owners and managers read it
 * (`reports.read`); staff go back to More. Read fresh on every visit.
 */
export default async function ReportsPage({
  searchParams,
}: {
  searchParams: Promise<{ days?: string | string[] }>;
}) {
  const account = await currentAccount();
  if (account.state !== 'signed-in') return null;
  const current = await currentBusiness();
  if (current?.permissions.includes('reports.read') !== true) redirect(ROUTES.more);
  const days = reportDays((await searchParams).days);
  const report = await currentJson(`/v1/reports?days=${String(days)}`, ReportResponseSchema);
  return (
    <div className="mx-auto flex max-w-2xl flex-col gap-6 pb-24 desk:pb-0">
      <header className="flex flex-col gap-3">
        <div className="flex flex-col gap-1">
          <h1 className="m-0 type-display">Reports</h1>
          <p className="m-0 type-body text-ink-2">
            How {current.business.name} did in the last {days} days, and what I did for it.
          </p>
        </div>
        <nav aria-label="Period">
          <ul className="m-0 flex list-none gap-1 rounded-pill bg-surface-2 p-1">
            {REPORT_LIMITS.periods.map((option) => {
              const selected = option === days;
              return (
                <li key={option} className="flex-1">
                  <Link
                    href={reportsHref(option)}
                    aria-current={selected ? 'page' : undefined}
                    className={cx(
                      'flex min-h-11 items-center justify-center rounded-pill px-4 type-label whitespace-nowrap no-underline',
                      selected ? 'bg-surface text-ink shadow-raised' : 'text-ink-2 hover:text-ink',
                      FOCUS_RING,
                    )}
                  >
                    {REPORT_PERIOD_LABEL[option]}
                  </Link>
                </li>
              );
            })}
          </ul>
        </nav>
      </header>
      {report === null ? (
        <p role="alert" className="m-0 rounded-md bg-warn-soft px-4 py-3 type-label text-warn">
          I couldn’t read the numbers right now. Try again in a moment.
        </p>
      ) : (
        <Reports report={report} emptyHref={ROUTES.calendar} renderLink={kitLink} />
      )}
    </div>
  );
}
