import type { ReportResponse } from '@pepper/contracts';
import type { ReactNode } from 'react';
import { EmptyState, List, ListRow, Stat, Trend, type KitLink } from '../kit/blocks.js';
import { formatMoney } from '../kit/marks.js';
import {
  confirmAskWords,
  percentWords,
  releasedWords,
  REPORT_COUNTED,
  reportHasNumbers,
  reportTrend,
  revenueWords,
  shareWords,
  type ReportTrend,
} from './report-words.js';

// Reports (S73, ADR-0078; AC-X-269…278): the period's numbers as flat hairline blocks (nothing
// here needs a decision, DESIGN.md §2): booked revenue as the one large number, then the
// clients' numbers, top services and what Pepper did. Every number says in one line how it was
// counted, in the row's second line, which wraps and is never cut off at 375 px (AC-X-278).

export interface ReportsProps {
  report: ReportResponse;
  /** Where the empty state sends the owner (the calendar). */
  emptyHref: string;
  renderLink?: KitLink | undefined;
}

function Change({ trend }: { trend: ReportTrend | null }) {
  return trend === null ? null : <Trend {...trend} />;
}

/** A row's second line: what the number is of, then how it was counted. */
function Meta({ detail, counted }: { detail: string; counted: string }) {
  return (
    <>
      <span className="block">{detail}</span>
      <span className="block" data-testid="report-counted">
        {counted}
      </span>
    </>
  );
}

function NumberRow({
  id,
  title,
  value,
  detail,
  counted,
  trend,
  versus,
}: {
  id: string;
  title: string;
  value: string;
  detail: string;
  counted: string;
  trend: ReportTrend | null;
  /** A second number to compare with, under the value ("vs 33% unasked"). */
  versus?: string | undefined;
}) {
  return (
    <ListRow
      title={title}
      meta={<Meta detail={detail} counted={counted} />}
      trailing={
        <span className="flex flex-col items-end gap-1">
          <span className="type-title text-ink tabular-nums" data-testid={`report-${id}`}>
            {value}
          </span>
          <Change trend={trend} />
          {versus === undefined ? null : (
            <span className="type-caption text-ink-2 tabular-nums whitespace-nowrap">{versus}</span>
          )}
        </span>
      }
    />
  );
}

function Section({ id, title, children }: { id: string; title: string; children: ReactNode }) {
  return (
    <section aria-labelledby={id} className="flex flex-col gap-1">
      <h2 id={id} className="m-0 type-title">
        {title}
      </h2>
      {children}
    </section>
  );
}

/** The report's body for one period, from the api's numbers. */
export function Reports({ report, emptyHref, renderLink }: ReportsProps) {
  const { current, previous, days } = report;
  if (!reportHasNumbers(current)) {
    return (
      <EmptyState
        icon="reports"
        title={`Nothing to count in the last ${String(days)} days yet`}
        body="Book your first visits and I’ll count your revenue, no-shows and what I did for you here."
        action={{ label: 'Open the calendar', href: emptyHref, renderLink }}
      />
    );
  }
  const trend = (key: Parameters<typeof reportTrend>[0]) =>
    reportTrend(key, current, previous, days);
  const ask = confirmAskWords(current.confirmAsk);
  return (
    <>
      <section aria-label="Booked revenue" className="flex flex-col gap-2">
        <Stat
          size="xl"
          value={formatMoney(current.revenue.cents)}
          valueTestId="report-revenue"
          label={`Booked revenue · ${revenueWords(current.revenue)}`}
        />
        <Change trend={trend('revenue')} />
        <p className="m-0 type-caption text-ink-2" data-testid="report-counted">
          {REPORT_COUNTED.revenue}
        </p>
      </section>

      <Section id="report-clients" title="Your clients">
        <List>
          <NumberRow
            id="no-shows"
            title="No-show rate"
            value={percentWords(current.noShows)}
            detail={shareWords(current.noShows, 'visit', 'visits')}
            counted={REPORT_COUNTED.noShows}
            trend={trend('noShows')}
          />
          <NumberRow
            id="rebooked"
            title="Rebook rate"
            value={percentWords(current.rebooked)}
            detail={shareWords(current.rebooked, 'visit due', 'visits due')}
            counted={REPORT_COUNTED.rebooked}
            trend={trend('rebooked')}
          />
        </List>
      </Section>

      <Section id="report-services" title="Top services">
        {current.topServices.length === 0 ? (
          <p className="m-0 type-body text-ink-2">No visits went ahead in this period.</p>
        ) : (
          <List>
            {current.topServices.map((service) => (
              <ListRow
                key={service.serviceId}
                wrap
                title={service.name}
                meta={`${String(service.visits)} ${service.visits === 1 ? 'visit' : 'visits'}`}
                trailing={
                  <span className="type-title text-ink tabular-nums">
                    {formatMoney(service.cents)}
                  </span>
                }
              />
            ))}
          </List>
        )}
        <p className="m-0 type-caption text-ink-2" data-testid="report-counted">
          {REPORT_COUNTED.topServices}
        </p>
      </Section>

      <Section id="report-pepper" title="What I did">
        <List>
          <NumberRow
            id="pepper-filled"
            title="Booked thanks to me"
            value={formatMoney(current.pepperFilled.cents)}
            detail={`${String(current.pepperFilled.visits)} ${current.pepperFilled.visits === 1 ? 'visit' : 'visits'}`}
            counted={REPORT_COUNTED.pepperFilled}
            trend={trend('pepperFilled')}
          />
          <NumberRow
            id="released"
            title="Visits released"
            value={String(current.released.released)}
            detail={releasedWords(current.released)}
            counted={REPORT_COUNTED.released}
            trend={null}
          />
          <NumberRow
            id="texts"
            title="Texts handled"
            value={percentWords(current.textsHandled)}
            detail={shareWords(current.textsHandled, 'text', 'texts')}
            counted={REPORT_COUNTED.textsHandled}
            trend={trend('textsHandled')}
          />
          {ask === null ? null : (
            <NumberRow
              id="confirm-ask"
              title="Asking early"
              value={ask.value}
              versus={ask.versus}
              detail={`${ask.detail} ${ask.verdict}`}
              counted={REPORT_COUNTED.confirmAsk}
              trend={null}
            />
          )}
        </List>
      </Section>
      <p className="m-0 type-caption text-ink-2">
        ▲/▼ compares a number with the {days} days before, from 5 visits or texts in each.
      </p>
    </>
  );
}
