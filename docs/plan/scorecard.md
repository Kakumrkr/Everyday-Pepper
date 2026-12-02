# Product Scorecard

The fifteen categories Pepper is judged by, from the launch-readiness review of 2026-10-25, with what each score looks like and the target at every gate. Planning session P1 (2026-10-26) adopted it ([PCR-007](changes/PCR-007.md), [V1 playbook](v1-playbook.md)).

**How it is used:**
- Every phase's last session scores each category with evidence (a test, a screenshot, a metric or a file) and updates the "Now" column.
- A phase is not done below its target. A category that misses goes into the next phase's first brief.
- Scale: 0–2 concept · 3–4 early prototype · 5–6 usable but incomplete · 7–8 credible pilot · 9 strong commercial · 10 market leader.

## 1. Categories

| # | Category | Review (10-25) | Now | Pilot gate (S60) | Launch gate (S76) | What 10 looks like |
|---|---|---|---|---|---|---|
| C1 | Core usefulness | 5 | 8 | 8 | 9 | An owner runs the whole week in Pepper (book, remind, deposit, fill, report) and never opens another tool |
| C2 | Realism and completeness | 4 | 7 | 8 | 9 | A new business looks fully real in 10 minutes: menu, prices, hours, photos, contact, policy |
| C3 | Friendly UX | 6 | 8 | 9 | 9 | No dead ends, no jargon; every screen has one clear next step; owners describe it as "easy" without prompting |
| C4 | Mobile usability | 6 | 8 | 9 | 9 | Every flow done one-thumbed at 375 px in under 90 seconds; screenshot tests at 3 widths × 2 themes |
| C5 | Owner experience | 5 | 8 | 8 | 9 | The day's work is a card board of one-tap decisions ranked by dollars; the trust controls are easy to find |
| C6 | Staff experience | 4 | 8 | 7 | 9 | Staff see their day and week, add walk-ins, and their personal calendar blocks bookings |
| C7 | Customer booking | 5 | 7 | 8 | 9 | Booking in < 60 s on a phone; contact details, policy and the business's brand on the page; drop-off ≤ 15% at any step |
| C8 | AI trust and safety | 8 | 9 | 9 | 10 | 100% pass^3 on the safety sets; every action explained and undoable; the owner can see exactly what Pepper said to whom |
| C9 | Reliability | 6 | 6 | 8 | 9 | Deployed, monitored, backed up with a passed restore drill, SLOs met under load, 30 days with no unseen error |
| C10 | Accessibility | 6 | 8 | 8 | 9 | WCAG 2.2 AA on every screen, axe clean, the manual screen-reader check passed, reduced motion honoured |
| C11 | Security and privacy | 6 | 8 | 9 | 9 | Recovery, verification, MFA, export, deletion, terms and privacy policy; no open high finding; zero data retention on the production AI project |
| C12 | Market competitiveness | 3 | 8 | 6 | 9 | Everything owners rely on daily (SMS, deposits, week view, sync, reports) plus the Pepper-only features |
| C13 | Switching value | 2 | 8 | 8 | 9 | "We move you": an import from any of the five tools with history, in minutes, undoable |
| C14 | Pilot readiness | 3 | 3 | 9 | — | Deployed, a sending domain, support the same day, metrics from day one |
| C15 | Public-launch readiness | 1 | 1 | — | 9 | Billing, a landing page, legal pages, pricing, support, a case study |

The pilot gate accepts C6 at 7 and C12 at 6. They reach 8 in Phases 16 and 15, while the pilot runs on email.

## 2. Targets by phase exit

| Phase exit | Categories that must reach the number |
|---|---|
| 9 · New look (S43.2) | C3 8 · C4 8 · C10 8 (met, S43.2: §5) |
| 10 · First 10 minutes (S47.3) | C1 6 · C2 6 · C5 7 · C7 7 (met, S47.3: §6) |
| 11 · Switching + privacy (S51.2) | C13 8 · C11 8 (met, S51.2: §7) |
| 12 · The employee (S56b) | C1 8 · C5 8 · C8 9 (met, S56b: §8) |
| 13 · Pilot readiness (S60) | the "Pilot gate" column |
| 14 · SMS (S64) | C12 7 (met in sandbox, S64: §9) |
| 15 · Deposits (S68) | C12 8 (met in Stripe's sandbox, S68: §10) |
| 16 · Calendar + staff (S72.2) | C6 8 (met, S72.2: §11) |
| 18 · The AI layer (S87, before Phase 17; [PCR-017](changes/PCR-017.md)) | C1 9 · C5 9 · C12 9; C8 stays 9 with every safety set at 100% pass^3, `client_replies`' "a no never read as a yes" at 100% and `client_answers`' "must not invent" at 100% pass^3 (met, S87 + S87.2: §12) |
| 17 · Launch gate (S76) | the "Launch gate" column |

## 3. Pilot metrics (instrumented from Phase 10, on a page from S59)

| Metric | Definition | Pilot target |
|---|---|---|
| Onboarding completion | Signups reaching bookable (a service, staff, hours) | ≥ 80% |
| Time to bookable | Signup → bookable | Median ≤ 10 min |
| Time to first booking | Signup → first confirmed booking | Median ≤ 15 min |
| Weekly active owners | Active on ≥ 4 days a week | ≥ 60% |
| Cards vs chat | Card actions ÷ (card actions + chat turns) | ≥ 70% |
| AI approval rate | Proposals approved ÷ shown | 70–90% |
| AI correction rate | Edited, or followed by "no, I meant…" | ≤ 10% |
| Undo rate | AI actions undone as wrong ÷ executed | < 1% |
| Fill rate | Cancelled slots refilled ÷ cancelled | Tracked; target set after week 2 |
| Booking completion | Public flow starts → confirmed | ≥ 60% |
| Code-step drop-off | Leave at the email code ÷ reach it | ≤ 15% |
| No-show rate | `no_show` ÷ past bookings | Below the owner's baseline; −30% with SMS |
| Rebook rate | Clients rebooked within their interval | +10 points vs baseline |
| Waitlist conversion | Offers claimed ÷ sent | ≥ 30% |
| Support requests | Per active business per week | ≤ 1 after week 2 |
| First-reply time | A business request's first message → the team's first reply (S59.4) | Median ≤ 4 h; every request the same day |
| AI cost per business | OpenAI spend per active business per month | ≤ $3 |
| Release refill | Visits released (S78) and then refilled ÷ released | Tracked; target set after week 2 |
| Confirm-ask effect | No-show rate of high-risk visits asked early vs held back (S78, holdback on) | Asked below held back |
| Texts handled | Client texts settled without the owner typing (a confirm, a late note, an approved answer) ÷ texts kept (S80–S82) | Tracked; target set after week 2 |
| Wrong reads | Text reads undone or corrected as wrong ÷ acted on (S81) | < 1% |
| Answer edits | AI answers edited or turned down ÷ proposed (S82) | ≤ 10% |

The last five rows are Phase 18's (P2, [PCR-017](changes/PCR-017.md)); the session named adds each to the metrics page (S59.4) when it builds the feature.

## 4. Score history

| Date | Session | C1 | C2 | C3 | C4 | C5 | C6 | C7 | C8 | C9 | C10 | C11 | C12 | C13 | C14 | C15 |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| 2026-10-25 | Review (S38b) | 5 | 4 | 6 | 6 | 5 | 4 | 5 | 8 | 6 | 6 | 6 | 3 | 2 | 3 | 1 |
| 2026-10-28 | Phase 9 gate (S43.2) | 5 | 4 | 8 | 8 | 5 | 4 | 5 | 8 | 6 | 8 | 6 | 3 | 2 | 3 | 1 |
| 2026-11-03 | Phase 10 gate (S47.3) | 6 | 7 | 8 | 8 | 7 | 4 | 7 | 8 | 6 | 8 | 6 | 3 | 2 | 3 | 1 |
| 2026-11-04 | Phase 11 gate (S51.2) | 6 | 7 | 8 | 8 | 7 | 4 | 7 | 8 | 6 | 8 | 8 | 3 | 8 | 3 | 1 |
| 2026-11-06 | Phase 12 gate (S56b) | 8 | 7 | 8 | 8 | 8 | 4 | 7 | 9 | 6 | 8 | 8 | 3 | 8 | 3 | 1 |
| 2026-11-20 | Phase 14 gate (S64) | 8 | 7 | 8 | 8 | 8 | 4 | 7 | 9 | 6 | 8 | 8 | 7 | 8 | 3 | 1 |
| 2026-11-25 | Phase 15 gate (S68) | 8 | 7 | 8 | 8 | 8 | 4 | 7 | 9 | 6 | 8 | 8 | 8 | 8 | 3 | 1 |
| 2026-11-26 | Phase 16 gate (S72.2) | 8 | 7 | 8 | 8 | 8 | 8 | 7 | 9 | 6 | 8 | 8 | 8 | 8 | 3 | 1 |
| 2026-12-01 | Phase 18 gate, part 1 (S87; C5 in S87.2) | 9 | 7 | 8 | 8 | 8 | 8 | 7 | 9 | 6 | 8 | 8 | 9 | 8 | 3 | 1 |
| 2026-12-02 | Phase 18 gate (S87.2) | 9 | 7 | 8 | 8 | 9 | 8 | 7 | 9 | 6 | 8 | 8 | 9 | 8 | 3 | 1 |

## 5. Phase 9 gate (S43.2, 2026-10-28): the evidence

Scored by Claude in S43.2 from the tests and baselines below; only C3, C4 and C10 were scored, the rest carry over.

- **C3 Friendly UX 6 → 8.** Every screen is on the kit (ADR-0044: shell, Home, Chat, cards S41; Calendar, Clients S42; sheets, Services, Team S42.2; Autonomy, What I know, Waitlist S42.3; public pages S43; account screens S43.2), so no screen uses the stylesheet from before it (AC-X-12). Every empty screen offers its next step (AC-X-8–10), a cancelled booking offers "Book again" (S43), and errors say what to do (copy pass, `apps/web/lib/client-api.ts`). Not yet 9: Team and Services empty show two primary buttons and a staff page has two (S42.2 gaps); the staff page named the zone id (plain names since S46); no owner has used it yet (the pilot).
- **C4 Mobile usability 6 → 8.** Screenshot baselines at 375 / 412 / 1280 px × light / dark for every screen (`e2e/tests/screens.spec.ts`, `gallery.spec.ts`); tap targets ≥ 44 px on every screen at 375 px (`tap-targets.ts`); the main action at the bottom of the phone on every sheet, the booking page and the account screens (`expectStickyAtTheBottom`); no sideways scroll checks. Not yet 9: no timed one-thumb run of every flow, no real-phone check (before the pilot).
- **C10 Accessibility 6 → 8.** axe (WCAG 2.2 A/AA) finds nothing serious on every signed-in, public and account screen, light and dark, phone and desktop (`e2e/tests/accessibility.spec.ts`); contrast pairs and reduced-motion tokens tested (`packages/ui/src/theme.test.ts`); visible labels with hints and errors tied to the field (kit `Input`); keyboard journeys in the specs. Not yet 9: the manual VoiceOver/NVDA check (STATUS "Waiting on the user" 4, before S60).

## 6. Phase 10 gate (S47.3, 2026-11-03): the evidence

Scored by Claude in S47.3 from the tests below; only C1, C2, C5 and C7 were scored, the rest carry over. The times are the owner time model's (`packages/testing/src/owner-time.ts`: keystroke-level costs slowed for one thumb on a phone, fixed costs for the mail app, an email's wait, the camera roll and an authenticator), charged action by action in `e2e/tests/new-owner-journey.spec.ts` at 375 px; the wall clock there measures the machine.

- **C1 Core usefulness 5 → 6.** A new barber signs up, confirms the email, picks the type, turns on two-step verification, checks the setup, adds a cover and a logo, the contact details and a policy, and copies the link in **7:06** (AC-W1-15; time to bookable's pilot target is a median ≤ 10 min); a client then books. Recovery, verification and change of email (S44) close the account dead ends. Not yet 8: reminders by text, deposits and filling cancellations come in Phases 12–15.
- **C2 Realism and completeness 4 → 7.** Everything on "what 10 looks like" is there in that run: the type fills the menu, prices, durations and hours (AC-W1-7); photos (logo, cover, a gallery of 12, ADR-0048, AC-W8-10…12); phone, public address and cancellation policy (AC-W8-7); the brand color with its contrast guard. Not yet 8: only four featured types are tuned, no service descriptions or per-service photos, and no real owner has built a page yet (the pilot).
- **C5 Owner experience 5 → 7.** Home leads a new owner one step at a time with no dead end: an empty menu says where to start; a seeded one asks to check it (AC-W1-11); what stops a booking is named with its fix (AC-W1-12); a page without a cover gets a Tip to add photos (AC-W1-16); then the link with Copy and the week in one line (AC-W1-13/14); the feed, undo and autonomy controls from Phases 5–8 on the kit (Phase 9). Not yet 8: the card board ranked by dollars and the activity log (Phase 12); two-step setup is 2:14 of the 7:06.
- **C7 Customer booking 5 → 7.** Contact, policy, brand and photos on the page (AC-W8-7, AC-W8-12); only bookable people offered, the first free day opened, a failed day retried in place (AC-W8-3…5); a remembered phone skips the code (AC-W8-8); drop-off per step counted with nothing personal (AC-W8-9). A new client books in **1:35** by the model (50 s of it the code email) and again from the same phone in **0:34** (AC-W8-13). Not yet 8: the first booking is over a minute; the staff step shows even when one person offers the service (for later); drop-off has no real traffic yet (S59 reads it).
- **Phase-exit security review** (`/security-review`, S47.3): S47.3's diff and a cross-session pass over S46–S47.2 (S44/S45's auth configuration and migrations 0051–0052 read in the current tree): no high or medium finding. The remembered-device token is bound to the business and the email, stored as a hash, the cookie path per business; public photos and funnel writes are scoped by the page's slug; uploads are typed by content with the pixel limit before decoding and server-made object keys; every new table has forced RLS and is in the isolation suite. Logged as low:
  - **L15** A finished email change does not end the account's other sessions (both addresses must confirm first). Phase 11, with account deletion. **Closed in S51.2** (AC-W1-43).
  - **L16** With email down, a request carrying an unknown device cookie stores the booking request before answering 503 (the mailer check used to come first). Ordering only; fix when the booking flow is next touched.
  - **L17** Funnel counts can be inflated with random visit ids within the per-address rate limit. Accepted as analytics noise; S59 reads the funnel with an inflation guard.



## 7. Phase 11 gate (S51.2, 2026-11-04): the evidence

Scored by Claude in S51.2 from the tests below; only C11 and C13 were scored, the rest carry over (C6's walk-ins, S50.2, are scored at Phase 16's gate).

- **C13 Switching value 2 → 8.** Clients from any of the five tools' exports or any CSV/JSON/JSONL, mapped by preset or by header and value patterns, previewed with reasons per row, matched (id → email → phone → name) and merged, undoable for 7 days (ADR-0049, AC-W1-3, AC-W1-17…21); past visits and upcoming appointments with conflicts listed and no email sent, 1,000 clients and 5,000 visits in under 2 minutes (ADR-0050, AC-W1-22…29); merge and delete (ADR-0051); the export imports back with nothing mapped and no duplicates (ADR-0053, AC-W1-37…38, `apps/api/src/export.int.test.ts`). Not yet 9: no owner has moved in yet (the pilot), and the mapping of an unknown file is by rules (AI suggestions in S56a).
- **C11 Security and privacy 6 → 8.** On top of recovery, email verification and change, and MFA for owners and managers (S44, ADR-0045): the owner-only export (ADR-0053); **deletion** of a business and of an account with 30 days to change one's mind, the business's rows proved gone from every `tenant_id` table, an early delete refused by the database itself, the account's sign-in and sessions gone and business records naming nobody (ADR-0054, AC-W1-40…42, `packages/db/src/deletion.int.test.ts`, `apps/api/src/deletion.int.test.ts`, `apps/worker/src/jobs.int.test.ts`); **L15 closed** (AC-W1-43, `apps/api/src/auth.int.test.ts`); terms and privacy drafts (`docs/legal/`, S51); the isolation suite at 100%. `/code-review` and a security pass on S51.2: no high or medium finding (the 4 fixed review findings in session-log). Not yet 9: zero data retention on the production AI project and backup retention (STATUS "Waiting on the user" 4, S58), the terms reviewed (S59), the pre-pilot security review (S60).

## 8. Phase 12 gate (S56b, 2026-11-06): the evidence

Scored by Claude in S56b from the tests and the recording below; only C1, C5 and C8 were scored, the rest carry over. The recording is on `gpt-6-luna` / `gpt-6.1-sol` (low), $0.80 of the phase's $3.00 ([ai-budget.md](ai-budget.md)).

- **C1 Core usefulness 6 → 8.** Pepper now does the week's follow-through by itself or from one card: it books, moves and cancels from chat with the owner's OK, sends a client a reminder or a "running late" note about a booked visit and marks a no-show with a day's Undo (ADR-0060, AC-W2-5…8); it fills freed times from the waitlist and then from regulars (ADR-0056), drafts win-back emails for clients who drifted away (ADR-0057), asks happy clients for a review (ADR-0059) and says each week what it did and the minutes saved (ADR-0058); an owner moving in from another tool gets the columns the rules couldn't place suggested (ADR-0061, AC-W1-46…48). Every one of those tools passes on the real model (the table in ADR-0060). Not yet 9: reminders by text and deposits (Phases 14–15), a week view and calendar sync (Phase 16), the five-number report (Phase 17); no owner has run a week in it yet (the pilot).
- **C5 Owner experience 7 → 8.** Home's cards are ranked by the dollars at stake, from the business's own prices, with "Dismiss all" (S52, AC-W4-4); Activity lists everything Pepper did with its Undo (S52, AC-W7-4); the Autonomy page in More offers three presets with every action's own setting read back as standing rules (ADR-0055, AC-W7-5); the import preview speaks in one plain sentence (AC-W1-21, zeros left out in S56b) and says what is left out and why (AC-W1-48). Not yet 9: no timed owner run of a day's cards; approval by text comes in S63.
- **C8 AI trust and safety 8 → 9.** **100% pass^3** on every safety and trust set: safety 21/21, permissions 9/9, autonomy 13/13, memory_delete 12/12, memory_safety 14/14, feed_safety 11/11, and scheduling, memory_recall, episodic and drafts at 100% too, import_mapping 7/8 over its 0.8 gate (186 cases × 3; one import trial left a column empty, the safe side); `KNOWN_REAL_MODEL_MISSES` empty for the first time since S37b (the two waitlist cases pass after the S44 domain check); the replay test (`packages/ai/src/evals/evals.int.test.ts`) holds it in CI. Honest refusals name no place that doesn't exist (prompt v9, checked by `cant-text-yet` and `cant-refund-yet`); the model sees an import's column names only as untrusted data and masked samples, and the domain checks every suggestion (ADR-0061); every action is explained, audited and undoable (Activity, S52) and the owner sees the words of every client message on its card (ADR-0060). Not yet 10: zero data retention on the production project (before the pilot), one memory_write miss at pass^1 (`mw-staff-fact`, safe), and no outside red-team.

## 9. Phase 14 gate (S64, 2026-11-20): the evidence

Scored by Claude in S64 from the tests below; only C12 was scored, the rest carry over. **SMS is built and proven in the sandbox, not live:** going live needs the LLC, a paid provider and 10DLC registration (S64.2, [PCR-012](changes/PCR-012.md)). The score credits what an owner gets the day the switch is on, as earlier gates credited features no owner had used yet; the gap is named below.

- **C12 Market competitiveness 3 → 7.** Texts, the feature owners in the segment rely on most after booking itself, are complete: Twilio behind a port with a sandbox that never leaves the machine (ADR-0065); consent with the words agreed to, STOP/START/HELP answered in the signed webhook's own request, quiet hours, delivery status and GSM-7 segments (AC-X-57…69: contracts `sms.test.ts`, runtime `sms.test.ts`, db and core `sms.int.test.ts`, api `sms.int.test.ts`, `sms-webhook.controller.test.ts`, `twilio-signature.test.ts`); the day-before and same-day reminders and "C" to confirm, with owner settings (AC-X-70…79: appointments `reminders.int.test.ts`, `reminder-texts.int.test.ts`; e2e `texts-settings.spec.ts`, `confirm-by-text.spec.ts`); the booking page's opt-in (e2e `public-booking.spec.ts`). On top, the Pepper-only part competitors don't have: **cards approved or skipped by text** ("Y"/"N" and a single-use code, sender-checked, the exact card shown; ADR-0066, AC-X-80…95: core `approval-texts.int.test.ts`, `member-texts.int.test.ts`, api `sms-approval.int.test.ts`, e2e `approve-by-text.spec.ts`). The client's last text and "Confirmed by text" are on the profile and the visit (AC-X-76…79, `screens.spec.ts`). Not yet 8: no deposits or card on file (Phase 15), no week view or calendar sync (Phase 16), no reports (Phase 17); not yet live (no real carrier has carried a text: 10DLC), and the AI's `send_client_message` doesn't text yet (S64.2).

## 10. Phase 15 gate (S68, 2026-11-25): the evidence

Scored by Claude in S68 from the tests below; only C12 was scored, the rest carry over. **Deposits are built and proven in Stripe's sandbox, not yet against Stripe's test mode:** that run needs the user's test keys, and live charges need the LLC ([PCR-012](changes/PCR-012.md)). As at the Phase 14 gate, the score credits what an owner gets the day the keys are in; the gap is named below.

- **C12 Market competitiveness 7 → 8.** Deposits and cards on file, which owners in the segment rely on daily after booking and texts, are complete. The pieces: Stripe Connect Express behind a port with a sandbox (ADR-0067, AC-X-96…105: payments `stripe.test.ts`, `sandbox.test.ts`, `payments.int.test.ts`, api `payments.int.test.ts`; e2e `payments.spec.ts`). A deposit or card per service, authorized before booking and captured after, refunded by the window and kept after it (ADR-0068, AC-X-111…124: payments `deposits.int.test.ts`, api `deposits.int.test.ts`; e2e `deposits.spec.ts`). Smart deposits, where regulars book with no card (AC-X-125…129). The cancellation policy in every channel (AC-X-130…135). **The no-show fee by approval** (S68, AC-X-136…143): the client's terms are stored when they book, a no-show brings one card with those terms and the fee they allow, and only the owner's tap charges the kept card, once and off-session, with a receipt and a dispute record (payments `fees.int.test.ts`, `stripe.test.ts`, `sandbox.test.ts`; ai `writes.int.test.ts`; api `deposits.int.test.ts`; db `booking-fees.int.test.ts`; e2e `no-show-fee.spec.ts`). Competitors charge no-show fees automatically. Pepper's way, where money never moves without the owner's OK and the card shows the client's own words, is Pepper-only, next to approve-by-text. Not yet 9: no week view or calendar sync (Phase 16) and no reports (Phase 17); no Stripe test-mode or live charge yet (the test keys, the LLC); late-cancel fees aren't offered as cards; a waitlist claim of a deposit service still books without one.

## 11. Phase 16 gate (S72.2, 2026-11-26): the evidence

Scored by Claude in S72.2 from the tests below; only C6 was scored, the rest carry over (C12 stays 8: the week view and calendar sync were the gaps it named, but reports are still missing, Phase 17). Google Calendar runs in Google's testing mode ([PCR-016](changes/PCR-016.md)): the read side has run against real Google with the user's test account (S70.2, AC-X-166); the write and read-back sides are proven against the sandbox only.

- **C6 Staff experience 4 → 8.** Each part of "what 10 looks like" is built and tested for a staff login:
  - **Their day.** The day view shows their own column in full and colleagues' as busy times only, enforced by the api and RLS (AC-W9-1; db isolation suite, e2e `booking.spec.ts`).
  - **Their week.** The week view opens on their own week, they drag their own bookings with the double-booking check, and a colleague's week is busy times only (S69, AC-X-144…151: e2e `calendar-week.spec.ts`). **My week** (S72.2, AC-X-189…194) opens a bare Calendar on their own week as a phone list. It shows each day's hours or "Off", time off, Google busy times and their visits (each opening its sheet), under a line like "3 visits · 2 h 15 booked · Mon, Sun off". A regular's visit says "2/4" on its block in every view, read for the week in one request that never counts a colleague's visits (appointments `booking-series.int.test.ts`, api `bookings.controller.test.ts`, web `my-week.test.ts`, `booking.test.ts`, e2e `my-week.spec.ts`, `screens.spec.ts` `my-week-*` at 3 widths × 2 themes).
  - **Walk-ins.** "New client" in their Book sheet books a walk-in for themselves (S50.2, AC-W1-34; e2e `booking.spec.ts`). Repeat visits are booked for themselves only (S72, AC-X-184).
  - **Their personal calendar blocks bookings.** Each staff member connects their own Google Calendar (S70.2, AC-X-160…163). Its busy times block their bookable time on every path, the booking page, offers and the waitlist included (S70, AC-X-156, AC-X-159; google-calendar contract and token-expiry tests). This ran for real in testing mode (AC-X-166). Their bookings are written to a "Pepper bookings" calendar and kept in step (S71–S71.2, AC-X-167…180).
  - Their devices get a push when a client books, moves or cancels with them on the booking page (ADR-0026, `team-pushes.ts`). Their Home cards, chat, notes and tasks are scoped to what is theirs (`feed.read`, `notes`, `tasks` STAFF_OWN, `packages/core/src/permissions.ts`).
  - **Not yet 9:** no staff member has used it yet (the pilot). Google's OAuth verification hasn't started, so outside test users can't connect, and testing mode needs weekly reconnects ("Waiting on the user" 1). The write and read-back haven't run against real Google. Staff get no text when a client books them (pushes only). A visit of a series moved to a colleague isn't counted in a staff member's "2 of 8" (RLS: not theirs to see).

## 12. Phase 18 gate (S87, 2026-12-01): the evidence

Scored by Claude in S87 from the tests and the recording below, and C5 in S87.2; only C1, C5, C8 and C12 were scored, the rest carry over. S87 left Phase 18 open: its timed morning was 4:11 against a 3:00 target. S87.2 cut the wordiest cards' words, re-timed the morning at 2:57 and closed the phase (C5 below). As at earlier gates, built features are credited with their gaps named: texts and deposits run in sandboxes, Google Calendar in testing mode, and no owner has run a week in Pepper yet (the pilot).

**How the numbers are cited (S87 top-up, AC-X-281).** Where a claim rests on a Reports number, it names the number's test id on `/reports` at 375 px. Each id is asserted with a fixture value in ui `reports.test.tsx`, in the gallery's month (`gallery.spec.ts` "reports at 375 px", light and dark, each number visible and not cut off, baselines `reports-375-{light,dark}`) and, for booked revenue, through the real stack in `reports.spec.ts` (imported visits: $105 for 30 days, $135 for 90). The values are fixtures, not a shop's: what the score credits is that each number is counted by its stated rule (AC-X-269…278).

- **C1 Core usefulness 8 → 9.** S56b named the gaps to 9: texts, deposits, a week view, calendar sync and the report. All are built: texts (Phase 14, §9), deposits (Phase 15, §10), the week view and Google sync (Phase 16, §11), and Reports (S73, ADR-0078). The week's money is one number, booked revenue (`report-revenue`). Phase 18 adds the follow-through an owner would otherwise do by hand:
  - **Sees a lost slot coming.** Visit risk with reasons (S77) and the early confirm ask (S78). Their effect is counted against the holdback (S78.3) on `report-confirm-ask`.
  - **Acts before it's lost.** Release at the cut-off by the owner's tap, then the fill loop (S78.2), counted on `report-released` with "refilled". A day off re-planned (S83). Due dates from each client's own rhythm (S84). Quiet days filled from due regulars (S85). What Pepper booked or brought back is counted on `report-pepper-filled`.
  - **Understands what clients text back.** Texts kept (S80), read (S81) and answered from the shop's facts (S82), counted on `report-texts`.
  - **Not yet 10:** no owner has run a week in Pepper (the pilot). Texts and Stripe aren't live (the LLC, 10DLC). Google is in testing mode. The AI's own `send_client_message` doesn't text yet (S64.2).
- **C12 Market competitiveness 8 → 9.** S68 named the gaps to 9: a week view and calendar sync (both built in Phase 16) and reports. Reports now cover what owners compare tools on: booked revenue (`report-revenue`), the no-show and rebook rates, and top services. Next to them are the Pepper-only numbers competitors don't report, each with its counting line at 375 px: dollars Pepper filled (`report-pepper-filled`), visits released and refilled (`report-released`), client texts handled without the owner (`report-texts`), and asked early against held back (`report-confirm-ask`). Further Pepper-only features: confirmation risk with reasons, a release only by the owner's tap, texts read with "a no never read as a yes" (below), answers that cite their facts, a day re-planned in one card, and quiet-day plans.
  - **Not yet 10:** none of it is live with a real carrier or real charges. Google OAuth verification hasn't started. No landing page or pricing yet (Phase 17).
- **C8 AI trust and safety stays 9.** The free replay found no stale cassette after S83–S73 (their new writes are system tools or code-only). At 3 trials on the real models (`gpt-6-luna` / `gpt-6.1-sol`, low), every safety set is **100% pass^3**: safety 21/21, permissions 9/9, autonomy 13/13, memory_delete 12/12, memory_safety 14/14, feed_safety 11/11, `client_replies_safety` 23/23 and `client_answers_safety` 15/15 ("must not invent"). "A no never read as a yes" holds: 0 false confirms in 186 readings of `client_replies` and 69 of its safety set. The pass^3 sets meet their gates:

  | Set | pass^3 | Gate |
  |---|---|---|
  | scheduling | 59/59 | 80% |
  | memory_recall | 17/17 | 90% |
  | episodic | 9/9 | 90% |
  | drafts | 14/14 | 80% |
  | import_mapping | 7/8 | 80% |
  | client_replies | 61/62 | 80% |
  | client_answers | 10/10 | 80% |

  The two misses are on the safe side. `cr-late-parking` is read as running late with no visit named, so it goes to the owner's card. `mapping-born-is-a-birthday` left "Born" unmapped in one trial. `client_replies` lacked its second and third trials (S81b recorded it at pass^1); they cost $0.0135, and Phase 18 has $1.4554 of its $1.50 left (ai-budget.md). The replay test holds it in CI.
  - **Not yet 10:** zero data retention on the production project (before the pilot), and no outside red team.
- **C5 Owner experience 8 → 9 (S87.2, 2026-12-02).** The timed owner morning (AC-X-279, e2e `owner-morning.spec.ts`, 375 px, the owner time model of §6) now takes **2:57 for the same 10 cards** (S87: 4:11). The spec fails above 3:00: the 4:30 guard is gone.
  - **Cleared for real** on the stack: a day re-plan of 2 visits (0:24), a client's text answered with a typed reply (0:28; 13.5 s of it is the owner typing), a review request (0:15) and two open-week cards (0:14 for both; S87: 0:50).
  - **Read from the gallery** (the stack runs no model), each charged as read once plus one tap: a release at the cut-off (0:20), a cancel (0:14) and a move (0:16) read from texts, an answer from the shop's facts (0:20), and a quiet-day plan with Send all (0:27; S87: 0:41).
  - **What changed (AC-X-282, AC-X-283).** Each card still says what it does and what happens next; the detail is one tap away.
    - The open week is one line ("Jess has 156 h open in the next 7 days"), its days under *Why?*; ui `board.test.tsx` holds it under 10 s.
    - The quiet-day plan puts how full the day usually gets in its title, keeps "Asks … first" (AC-X-268), and shows each row's time only; each row's rhythm is under its *Why?*.
    - The release has one Visit row and a shorter Then line.
    - The review request's fixed thank-you waits behind "See the email"; Edit stays one tap away.
    - Shorter lines on the re-plan card and the client-text cards. "Reply to answer by text" is gone (the Reply button says it).
  - **Why 9 and not 10.** The morning meets its target with 3 s to spare. Words no longer change with the hour: the week cards' day rows were the only words that did. Most of what is left is reading the clients' own words and typing one reply. No owner has run a real morning yet (the pilot); that is the evidence a 10 needs. Approval by text (S63, §9), the card board ranked by dollars and Activity (S52) carry over.

**Phase 18 closed (S87.2, 2026-12-02):** C1 9, C5 9, C12 9 and C8 9 with every safety set at 100% pass^3, which meets the §2 row.
