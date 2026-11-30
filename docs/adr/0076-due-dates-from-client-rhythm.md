# ADR-0076: A regular's due day comes from their own rhythm, with a range and a slipping day

- **Status:** Accepted. Approved by the user at the S84 brief on 2026-11-30 ("Start with your recommendation and complete the session successfully"). D-1: the client's own gaps come first. D-2: one visit gives nothing. D-3: the range is the 25th to 75th percentile of the last 8 gaps, and slipping starts at the end of the range. With two visits, the range is the service's interval ±25%. D-4: one session.
- **Date:** 2026-11-30
- **Builds on:**
  - ADR-0039: the insight providers and `rebooking_due`.
  - ADR-0040: the morning drafts and their caps.
  - ADR-0056: the fill loop's regulars.
  - ADR-0057: "Haven't been back".

## Context
Before S84, `rebooking_due` (`packages/modules/appointments/src/insights/providers.ts`) worked like this:
- It used the service's `rebookAfterDays` whenever the service named one, even for a client with many visits.
- It fell back to the client's median gap only when the service named none.
- It showed one due day, with no sense of how regular the client is.

A client who comes every 3 weeks for a 6-week service was nudged 3 weeks late. A client with a loose rhythm and one with a tight rhythm looked the same. The *Why?* said "usually rebooks every 42 days", which the owner can't check against the client.

## Decision
1. **A pure rhythm rule.** `clientRhythm(gapDays, serviceDays)` (`insights/rhythm.ts`, constants in `CLIENT_RHYTHM`) decides each client's rhythm. It uses no model and no clock.
   - **3 or more visits:** the client's own gaps decide. Only the most recent 8 gaps count. The usual gap is their median. The usual range runs from the 25th to the 75th percentile of the gaps.
   - **Exactly 2 visits:** the service's `rebookAfterDays` is the usual gap, with ±25% as the range.
   - **1 visit, or 2 visits with no service interval:** nothing.
   - **Limits:** every number is kept between 7 and 365 days.
   - **Slipping:** starts at the end of the range, never sooner than 7 days after the due day.
   - **Gone:** the suggestion goes at twice the usual gap, and never sooner than 7 days after slipping, so an irregular client is never dropped before they slip.
   - A property test checks the order: range start ≤ usual gap ≤ range end ≤ slipping < gone ≤ 730 days, inside the insights history.
2. **The payload gains the range, `intervalDays` keeps its meaning.**
   - `RebookingDuePayloadSchema` gains optional `usualFromDays`, `usualToDays` and `slippingOn`. They are optional so items written before S84 still parse.
   - `intervalDays` stays "the usual gap". Two things read it unchanged: the one-nudge-per-client-per-interval cap (`listDraftableRebookings`) and the fill loop's regulars.
   - `basis` keeps its two values. `client_median` now also wins over a service interval.
3. **The morning drafts take the most slipping first.** `listDraftableRebookings` orders by the slipping day (an older item: its due day), then the due day.
   - The 20-a-day cap now picks the clients furthest past their own range, not the ones with the earliest due day.
   - The fill loop's regulars keep their published order (ADR-0056), on the new due days.
4. **The words say why, in one line.** The *Why?* names the client's usual range and how long it has been, in the same unit: "Usually every 5 to 6 weeks, now 8."
   - Under two weeks the line is in days. With two visits it names the service and its own interval ("Color touch-up is usually rebooked every 6 weeks, now 8"): the ±25% band is a rule for slipping, not something anyone watched (S84 review).
   - The line sits on a regular's own card and as the second line of each row in the grouped card. It wraps and is never cut off at 375 px.
   - The nudge's *Why?* fact says the range too.
   - Items from before S84 keep their old words.
5. **No prompt or chat tool changes.** The writer still gets only the last visit, and `get_feed` still outputs `lastVisit`, `intervalDays` and `dueOn`. Neither the cassettes nor the evals change.

## Consequences
- **Fewer first-time nudges.** A client with one visit is no longer nudged, even when the service names an interval. A first-timer's follow-up belongs to a later session (win-back, or a "come back" offer).
- **Due days can move.** A regular whose own rhythm differs from the service's gets a different due day. The feed's dedupe key includes the day, so the old item expires and a new one opens at the next insights pass. The nudge cap counts proposals per client, not per item, so no client is nudged twice for this.
- **A waiting client gets no second card.** If a regular's due day moves while their nudge waits on an OK, the new item would have a new key. The insights pass now skips a `rebooking_due` candidate whose client has a waiting item (`syncFeedItems`, S84 review), so Home never shows that client twice.
- **Same-day bookings are one visit.** Two bookings on one local day (a cut, then a beard trim) count once, so a 0-day gap never pulls a rhythm down (S84 review).
- **Older items sort by their due day.** Until the insights pass rewrites them, items written before S84 sort by their due day, which sits ahead of every slipping day. No pilot data exists yet, and the first pass after the deploy rewrites them.
- **Win-back is not aligned yet.** "Haven't been back" (`win-back.ts`, ADR-0057) still uses the service's interval first, or the one gap. The two rules can disagree on a client's due day until a later session aligns them.
- **The rebook-rate metric keeps its own rule.** The pilot's rebook rate (AC-X-52) computes its intervals in SQL, with the service's interval first. It doesn't read the feed, so it is unchanged. Aligning it is left for later, with win-back.
- **Nothing new is kept.** The range is worked out from bookings the business already holds, and is stored only in the feed item. `legal.ts`, the export and the deletion don't change.
