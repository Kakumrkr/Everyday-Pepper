# ADR-0077: A quiet day ahead becomes one card offering its times to due regulars

- **Status:** Accepted. Approved by the user at the S85 brief on 2026-11-30 ("Start with your recommendation and complete the session successfully"). D-1: quiet means a forecast under 50%, 2 to 14 days out. D-2: with under 4 weeks of Pepper history, the booked share only, under 30%, 2 to 7 days out. D-3: up to 6 regulars a card, inside the 20 a day. D-4: at most 3 cards, nearest first. D-5: a quiet day leaves the "open all week" card. D-6: one session, no recording.
- **Date:** 2026-11-30
- **Builds on:**
  - ADR-0039: the insight snapshot and providers.
  - ADR-0040: rebooking nudges, `write_draft` and their caps.
  - ADR-0043: Home's card board.
  - ADR-0075: a group of proposals as one card with "approve all".
  - ADR-0076: due regulars, most slipping first, and the one-line *Why?*.

## Context
Pepper saw open time only for today and the next six days (`schedule_gaps`), and only as minutes open. An owner had no early warning that a day next week will stay thin, and the morning drafts offer regulars a time tomorrow only. Phase 18 asks for a quiet-week plan from the shop's own bookings, with no model and no recording.

## Decision
1. **A pure forecast.** `forecastDays(snapshot)` (`insights/forecast.ts`, constants in `QUIET_WEEK`) reads every local day 1 to 14 days out on which someone works:
   - **Booked share:** occupied minutes (buffers included) inside the active staff's working time, net of time off, over that working time.
   - **Gain:** for each of the last 8 same weekdays, its final booked share (confirmed, completed and no-show visits) minus its share booked by the same number of days before it (bookings created by then, including ones cancelled later). A past weekday counts when the shop was on Pepper by then (its first non-imported booking) and someone worked it.
   - **Forecast:** the booked share plus the median gain, capped at 100%, with 4 or more counted weeks; otherwise `null`. **Usually** is the median final share of those weeks.
   - Imported bookings never count: their `created_at` is the import's, not the booking's.
2. **Quiet days.** Forecast under 50%, 2 to 14 days out; without a forecast, booked under 30%, 2 to 7 days out. Tomorrow stays with the morning drafts. At most 3 quiet days, nearest first.
3. **The nudges.** The quiet-week pass (`packages/ai/src/drafts/quiet-week.ts`) runs in the worker's morning job right after the morning drafts, as its own pass. For each quiet day it takes the due regulars from `listDraftableRebookings` (most slipping first; the interval cap, the 7-day quiet window, opt-outs and missing emails as before), finds each a free time that day for their service (their staff member first), and proposes `send_rebooking_nudge` with `write_draft`'s words, linked to their feed item like a morning draft. Up to 6 a day, and the day's nudges from every pass stay within `DRAFT_LIMITS.perBusinessPerDay`. A regular is on one card at most.
4. **The card is the group.** The nudge gains an optional `quiet` argument (the day and its numbers), set by the domain only; the tool is never offered to the model, so the chat tools, the prompts and the cassettes are unchanged. No new feed kind and no migration. Home groups the proposals with the same quiet day into one card, like the re-plan card, with a row per regular, its email and its own Send, Not this and Undo, and "Send all n". Each row approves its own fingerprint. Shorter since S87.2 (AC-X-283): the title carries how full the day usually ends up ("looks 40% full (usually 75%)"), a row shows only its time and who, and each row's rhythm is under its *Why?* (the nudge's `rebooking_due` fact); "Asks … first" stays on the card (AC-X-268).
5. **Withdrawn when it fills.** Each run withdraws the waiting nudges of a day that is no longer quiet (`withdrawPendingProposal`). A sent one stays sent.
6. **The open-week card** leaves out a day that has a quiet-day card.

## Consequences
- An owner sees a thin day up to two weeks ahead as one card, and one tap offers its times to the regulars most overdue.
- Past capacity uses today's working hours: hours history is not kept. A past week with different hours reads a little off; the median damps it.
- A moved booking keeps its first `created_at`, so it counts as booked earlier than its new day was. Accepted.
- A card lasts a day, like every proposal (24 hours). Its regulars are not asked again within their interval, whether it was sent or lapsed, so a lapsed card is not made again for the same people.
- Nothing new is kept or sent beyond the existing nudge: no change to `legal.ts`, the export or the deletion.
