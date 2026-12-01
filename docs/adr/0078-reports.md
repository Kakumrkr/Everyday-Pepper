# ADR-0078: Reports count the business's numbers from its own rows, each saying how

- **Status:** Accepted. Approved by the user at the S73 brief on 2026-12-01 ("Start with your recommendations and complete the session successfully"). D-1: one session. D-2: the last 30 days first, with 7 · 30 · 90, and a change against the period before from 5 cases. D-3: booked revenue is visits that ended and went ahead, at the price booked, imported ones included. D-4: owners and managers only.
- **Date:** 2026-12-01
- **Builds on:**
  - ADR-0058: the week card's rule for what Pepper had a hand in.
  - ADR-0071: early asks, releases and the holdback (S78, S78.2, S78.3).
  - ADR-0072, ADR-0073, ADR-0074: client texts kept, read and answered.
  - The operator metrics (S59.4, S59.4.2; migrations 0073, 0074): the no-show, refill and rebook rules.

## Context
Owners had no page with their own numbers. The operator's pilot metrics count every business together, through definer functions, and aren't for owners. Phase 18 also needs three of its numbers in front of the owner: visits released and refilled, whether asking early lowers no-shows (against the holdback), and how many client texts Pepper handled without the owner (PCR-017; scorecard C1, C12).

## Decision
1. **One read in the business's own transaction.** `GET /v1/reports?days=7|30|90` (default 30) reads under RLS, never across businesses (`packages/db/src/repositories/report.ts`), and returns the period and the one before. A new permission, `reports.read`, gives it to owners and managers.
2. **Pure rules.** `buildReport` (`appointments/src/insights/report.ts`) turns the rows into numbers, and the tests compare them with hand-summed fixtures:
   - **Booked revenue:** visits whose end falls in the period, confirmed or completed, at the booked price, else the service's. Imported visits count; unpriced ones are counted and named.
   - **No-show rate:** visits that started in the period, not cancelled or imported (the operator's rule).
   - **Rebook rate:** AC-X-52's rule (migration 0074's SQL, scoped to the business).
   - **Top services:** the top 3 by visits, then dollars, then name.
   - **Dollars Pepper filled:** the week card's rule over the period (`buildWeekValue`).
   - **Released and refilled:** done releases (`booking.release`, not undone). A release is refilled when another visit with the same staff member, booked after it, overlaps its time.
   - **Asked against held back:** read from each visit's own marks. Asked means asked early (48 h or more before the start, `earlyAskMinHours`: the day-before reminder asks to confirm too, later) and never held back; held back means held back and never asked. A visit held back and asked once the switch went off is in neither, so no switch-off time is needed (ADR-0071 item 22). It shows only with a held-back visit, and says which was lower only from 5 visits on each side. Rates are compared exactly, without division.
   - **Texts handled:** client texts that came in the period that Pepper settled. That is a confirm or a late note (`client_texts.settled`, below), or Pepper's answer (`words_by` `ai`) sent to that client before their next text.
3. **A text keeps what Pepper settled it as.** The card's outcome is replaced by the client's next text, so `client_texts.settled` (`confirmed` | `told_staff`; migration 0097) is set once by `actOnClientText`. It is deleted with the text (90 days, or with the client), is in the export (`handledByPepper`), and the privacy page says so.
4. **The screen.** `/reports` (Pepper group, after Activity) renders kit `Reports`:
   - Booked revenue is the one large number.
   - Then the clients' numbers, top services and "What I did".
   - Every number says in one line how it was counted (`REPORT_COUNTED`), in the row's second line, which wraps.
   - Service names wrap (kit `ListRow` `wrap`).
   - Changes show from 5 cases in both periods: money in dollars, rates in points of the shown percents.

## Consequences
- An owner sees revenue, no-shows, rebooking and what Pepper did, and how each was counted, from day one; a period with nothing says what to do next.
- Texts older than 90 days are gone, so the 90-day text count can run short; its line says texts are kept 90 days.
- Text reads before S73 have no `settled` mark: their confirms and late notes count as not handled.
- The rebook rate still uses the service's interval or the client's median, not S84's rhythm (S84 "For later").
- A soft-deleted client's visits still count in revenue, no-shows and top services (they happened), while "Booked thanks to me" follows the week card, which leaves them out. A hard-deleted client's rows are gone from all of them.
- Each read runs twelve queries (six for each period); at pilot sizes that is well within the request budget.
