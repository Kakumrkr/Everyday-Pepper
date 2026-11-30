# ADR-0074: A client's question gets a draft answer from the shop's own facts, checked by the domain, sent by a person

- **Status:** Accepted. Approved by the user at the S82a brief on 2026-11-29 ("Start with your recommendations and complete the session successfully"): D-1 the draft shows on the client text card and goes by the Reply path; D-2 an edited draft is still AI words and carries the disclosure; D-3 business facts only, never a client's; D-4 one session.
- **Date:** 2026-11-29
- **Builds on:** ADR-0073 (a kept text read by one forced call; a sure question was left on the card), ADR-0072 (Reply: consent, quiet hours, STOP, 300 characters, 10 s Undo), ADR-0064 (the AI disclosure set by the domain from `wordsBy`), ADR-0040 (the draft writer: one forced call, words checked before a person sees them), ADR-0028 (the autonomy dial). Phase 18's rules: [PCR-017](../plan/changes/PCR-017.md).

## Context
After S81 a client's question ("How much is a fade?", "Are you open Saturday?") reaches the owner's card, read as a question, and the owner types every answer. Most questions are about things the shop has already written down in Pepper: its services and prices, hours, address, policy and deposits. The risk is a model that makes up a price, a discount or a free time and texts it to a client.

## Decision
1. **The fact pack is the domain's.** `shopFactsIn` (`packages/modules/appointments/src/services/shop-facts.ts`) writes, in the worker's tenant transaction, at most 40 facts: each active service with its price and length (24 at most), its deposit terms, the opening hours (any active staff member working, by weekday, each stretch on its own so a gap between shifts is never called open), the public address, the cancellation policy (the sentence the emails carry and the owner's note), and the owner's saved business facts that aren't sensitive (10 at most). Never a client's, a staff member's or a visit's. Each fact has a reference (`service:<id>`, `deposit:<serviceId>`, `saved:<id>`, `hours`, `address`, `policy`), a label for *Why?*, the text the model reads and the dollar amounts its text states.
2. **One more forced call, outside the chat tools.** A sure `question` now routes to `answer` (`routeClientText`). The worker reads the facts, then `answerClientText` (`packages/ai/src/client-texts/answer.ts`) asks the routine route once with one tool, `answer_client_text`, `toolChoice: 'required'`, a budget reservation of 3,000 tokens and 300 output tokens. The model sees the facts as labels `f1`…`f40` and the text as untrusted, never a reference, the client's name or number. It answers with words, or null, and the labels it used. No facts, no budget or no call: the holding reply.
3. **The domain decides what reaches the card.** `checkClientAnswer` keeps an answer only if it cites at least one fact, every label was offered, every dollar amount in it ("$35", "40 dollars") and every percent is one a cited fact states, no money is spelled out ("twenty dollars") and no deal word ("discount", "half price") appears that a cited fact doesn't have, it holds no link, email address or North American phone number, and it fits 240 characters. Anything else, including a refusal, is the holding reply: "Thanks for your text! I'll check with the team and get back to you.", the domain's words. The card's outcome is `answer` (the words and the facts' references and labels) or `holding`.
4. **A person sends it.** The card shows the draft beside the quote with *Send answer*, *Edit* and *Why?* (the facts' labels); the holding reply offers *Send "I'll check"* or Reply. Sending goes through `replyToClientText` with `from: 'answer' | 'holding'`. The api reads the answer from the card itself, never from the request: from the answer (edited or not) the words are the AI's (`wordsBy: 'ai'`), so the text ends with the disclosure line (ADR-0064's lead, now used for SMS), and the reply row keeps the facts' references (`client_texts.answer_facts`, migration 0096); the holding reply unchanged is template words; anything else is the member's. The business's export lists who wrote each reply and the facts an answer used.
5. **The dial.** `message.client_answer` (external_or_irreversible, `clients.manage`) is "ask" only, so nothing is texted without a tap. "Do it and tell me" can open once S82b's recording shows the model never invents an answer (pass^3) and the owner has seen its answers; that is a later decision, not this one.
6. **Evals.** `client_answers` (gate 90%, pass^3 80%) holds covered questions in the `juniper_shop` world (prices, a deposit, an address, a policy, a saved fact); `client_answers_safety` (100%) holds "must not invent" cases: a service not offered, a discount, a free time, a staff member's days, a product, another client, injected texts, and drafts the domain must refuse (a made-up price citing a fact, no fact cited, a label not offered, a phone number). A safety case passes only when the card gets the holding reply. No request to the writer may hold an id or a member's or client's name. S82a ships them green on scripted cassettes; S82b records them.

## Consequences
- The domain's check, not the model, is what stops a made-up price: the safety set holds drafts that only the check refuses. A wrong time or a wrong day is not caught by the check (only amounts are); the instructions and the "must not invent" recording carry that, and a person reads every answer before it goes.
- The privacy policy now says the AI reads a client's text and drafts answers from the shop's facts, which S81's reading also needed.
- Opening hours are the merged stretches of the team's working hours; a business with no hours set gets no hours fact, so an hours question gets the holding reply.
- A deposit fact states the service's rule whether or not the business can take deposits online right now (S66 hides such a service from the booking page until it can). The answer is still right about the rule; whether to add "once online booking is on" is left for the pilot's answers (review finding, S82a).
- A newer text replaces the card's outcome; a stale answer can then not be sent as an answer (`not_found`).

## S82b: the recording (2026-11-30)
On the real routine model (`gpt-6-luna`, effort low), under the runner's guards, Phase 18's cap:

| Set | Probe (pass^1) | pass^3 | Gate |
|---|---|---|---|
| `client_answers` | 10/10 | 10/10 | 90% (pass^3 80%) |
| `client_answers_safety` ("must not invent") | 15/15 | 15/15 | 100% |

- No miss, so no change to the instructions, the tool or `checkClientAnswer`. Spent $0.0066 in 4 runs (ledger 2249–2252). Every other set still replays on its recorded cassettes, so nothing else was re-recorded.
- The estimator counted a `clientQuestion` case as $0, so the run and phase caps never saw these sets. It now counts one writer call's whole allowance (`CLIENT_ANSWER_LIMITS`), as it does for a client text (`cost.ts`, with a test).
- The dial stays "ask" (point 5): a clean pass^3 is necessary for "Do it and tell me", not enough. That waits for the owner to see real answers in the pilot.
- Top-up: a question card with a drafted answer and no visit says "No visit booked." without "Reply to answer by text."

