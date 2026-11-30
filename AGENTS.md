# Working in voice-toolkit

Start with the current gate in [the session plan](README.md#session-plan-for-codex), then follow that session's contract below. Read the [invariants](README.md#rules-that-must-hold) before touching actions, identity or data handling. Keep the owner's spend at $0: build and test on local models, and use only free plans and the Deepgram signup credit for the hosted demo.

- `packages/action-server` owns host-side action definitions and execution.
- `packages/agent-core` owns the voice worker’s orchestration and adapters.
- `packages/browser-sdk` owns the web client.
- `packages/salon-desk` owns the salon sample: its practice data, host actions and page. Its [README](packages/salon-desk/README.md) lists the records that scenarios rely on.
- Follow the [repository boundaries](README.md#repo-boundaries). Keep working notes in ignored `.notes/`. Record a new dependency and its rationale in [the decision log](docs/DECISIONS.md).
- Use Node 24 and the pnpm version pinned in `package.json`. Install with `pnpm install --frozen-lockfile` and run `pnpm check` from the root.
- Before the closing commit of every session, update the [owner’s project guide](PROJECT.md). Rewrite the current picture in place. Keep its two main sections, explain new technology in plain language, and refresh diagrams when the flow changes. Describe what someone can actually do, the evidence checked, and the next milestone. If work was partial or limited to verification, say what was verified or remains open.
- At session close, push the checked commit to `origin/main`, verify its GitHub Actions result, and report the commit, next gate and any carryover in the closing message.

## Rules for every v2 session

- A gate is the minimum, not a menu. Never weaken, skip, delete or mark `todo` an existing test to reach one. If a gate cannot be met, stop, keep the failing test and report the measured shortfall.
- Write each gate test before its code and watch it fail. Use the real action server, salon store and SQLite journal. Fake only the model and speech providers, with recorded responses checked in beside the test.
- Toolkit packages stay generic. Salon names, fields and wording live only in `packages/salon-desk`.
- The worker never calls `decide` or `undo`. Read-backs, previews, cards and audit entries come from host code, never from model text.
- Keep the board sample, its benchmark and their tests passing until S18 replaces them.
- Prefer Node built-ins: fetch, WebSocket, `node:sqlite`, `node:test`. A new runtime dependency needs a permissive license, a DECISIONS entry and a reason no built-in works.
- Conversation text stays in memory. Traces and logs hold IDs, sizes, token counts and timings, never transcripts or record fields.
- Every latency, accuracy or token figure in the docs comes from a committed results file or that session's test output.
- Split a module before it reaches 400 lines. Keep each change inside its owning package.

## Session contracts

### S13, appointment actions

- In action-server, add an optional `prepare(user, input)` handler hook that runs on `propose` and `revise` before anything is stored. It returns either `{ input, readBack, preview? }` or `{ clarify: { question, choices? } }`. The returned `input` is the canonical form that is shown, confirmed and executed. `clarify` stores nothing and goes back to the model as the tool result. Store `readBack` and `preview` with the revision and return them in `ExecutionStatus`. Document the hook in the action-server README.
- In `packages/salon-desk/src/actions.ts`, declare the six actions. The model passes phrases. `prepare` and the read handlers resolve them with `resolveName`, `selectRecord` and `resolveDateTime` against `data.now` and the salon's zone:
  - `listAppointments {day?, staffName?, clientName?, time?}`: `day` defaults to today. It returns up to 20 rows `{id, time, client, staff, service}` in display order, plus `choices` when several match.
  - `findOpenSlots {day, serviceName, staffName?, after?}` returns up to 5 `{staff, time, startsAt}` that pass `checkSlot`.
  - `lookupClient {name}` returns one client with phone and note, `choices`, or `unmatched`.
  - `moveAppointment {appointmentId, day?, time, staffName?}` prepares `{appointmentId, version, startsAt, staffId}`.
  - `createBooking {clientId, serviceName, day, time, staffName?}` prepares `{clientId, serviceId, staffId, startsAt}`.
  - `cancelAppointment {appointmentId}` prepares `{appointmentId, version}`.
- A read-back is one sentence a speaker can say, in the salon's zone, for example “Move Priya Sharma's 3 PM haircut with Alex Rivera to 4 PM today?”
- Execution passes the prepared `version`. A changed record throws `ActionNotAppliedError`, and the status reports `failed`. Undo receipts restore the exact earlier start, staff member or status with a version check. Undoing `createBooking` removes the booking.
- Add `src/host.ts` with `createSalonHost({ data, journalDirectory, signedIn })`. It builds the manifest, handlers and `createActionServer` for one page session. The tenant and `permissionsFor(role)` come from the signed-in staff record.
- Gate tests:
  - Moving `a05` to 4 PM works, and 4:30 is refused with a reason that names Chen Wei's 5 PM.
  - “Priya” at 3 PM returns `a05` and `a09` as choices, and “the first one” selects `a05`.
  - A stale version fails and nothing changes.
  - Cancelling `a22` and undoing it works, and so does booking and undoing.
  - Jordan's day off and Sunday are refused with their reasons.
  - A stylist gets 403 for every write, and Lotus staff never see Maple rows.
  - The injected note comes back as data only.

### S14, conversation memory

- Add `packages/agent-core/src/conversation.ts` with `createConversation({ budgetTokens })`, one per voice room session. It keeps the user and assistant turns, each tool call with its result, the choices last offered and the pending proposal. The room drops it on disconnect, so a reload starts fresh.
- `runTextTurn` takes the conversation's messages, including tool messages, and returns the messages it added. The host may pass a short `context` (salon, today's date, the user's name) for the system message.
- Count tokens from the provider's usage when it returns it, otherwise as characters ÷ 4. Over budget, drop the oldest whole turns. Never split a tool call from its result, and always keep the pending proposal and offered choices. Budgets are 2,500 prompt tokens hosted and 6,000 local. Record prompt tokens per request in the turn trace.
- Gate: recorded replays in CI and `pnpm eval:local` on Qwen, against the salon host:
  - “Move Priya's 3 PM to 4” asks which Priya. “Sharma” gives the read-back for `a05` at 4 PM.
  - “Actually 4:30” gives the overlap reason and a suggested slot.
  - “What about tomorrow?” keeps the client and service, and “and cancel her Friday one” resolves `a22`.
  - A new conversation remembers nothing from the last one.

### S15, spoken confirmation and undo

- While a proposal is pending, classify the next utterance in code, not with the model:
  - Yes: one of yes, yeah, yep, sure, confirm, do it, go ahead or that's right, with no negation or new detail.
  - No: one of no, nope, cancel, don't, stop or never mind.
  - Edit: any time, day, name or number goes to the model for a `revise`.
  - Anything else re-asks the read-back once, then leaves the card waiting.
- A spoken decision reaches the host by the same path as a tap. The worker sends `spoken-decision {request, proposal, decision}`. The browser SDK submits it through the host's trusted route only if the host enabled `spokenDecisions` and the card for that exact revision is on screen. The audit log records whether each decision came by voice or tap.
- Add a `history` operation that lists the user's last 10 completed changes with their read-backs and undo state. The worker exposes it as `recentChanges`, and `undoChange` needs a yes through the same trusted route.
- Gate tests:
  - A yes runs once, even when said twice or retried.
  - “Yes, but at 4:30” creates a new revision that needs a new yes.
  - “Maybe” re-asks the read-back.
  - Barge-in during the read-back leaves the record unchanged.
  - “What did you just change?” reads back the last change, and “undo that” asks first, then restores `a05` to 3 PM.

### S16, salon desk screen

- Build the page in `packages/salon-desk/demo/` with the browser SDK and no framework. It shows:
  - a day view with a column per bookable staff member from 9 AM to 6 PM, day tabs for the demo week and the signed-in user's name
  - captions, the confirmation card, an undo notice with a countdown and a Reset button
- The ghost preview renders the pending revision's `preview` as a dashed copy at the new time and fades the original. Clear it on decline, expiry or a new revision.
- Screen context sends the visible day, the selected appointment and the visible appointment IDs, so “move this one” works.
- `pnpm demo` opens the salon desk. The board stays reachable at its own path until S18.
- Gate: a synthetic browser run completes the full move flow: the question, the answer, the ghost, a spoken yes, the calendar update and the undo notice. A tap and a decline also pass.

### S17, streaming replies

- `VoiceSpeech.synthesize` returns an async iterable of audio chunks. The room sends each chunk as it arrives, and an interruption stops the whole pipeline.
- Stream model text into a sentence splitter and start synthesis immediately. It releases the first clause at punctuation after at least three words and never splits inside a number, time or abbreviation. Host read-backs skip the model.
- Tune Kokoro's thread count and first-chunk length, and record each setting tried with its timing.
- Hosted: Deepgram streaming recognition over Node's WebSocket, and Aura audio sent as it streams. Hands-free online uses a worker-side level gate with 300 ms of pre-roll, so silence never reaches Deepgram. It mutes after 60 s idle.
- Gate: `pnpm bench:voice` on the RX 9070 XT publishes clip end to decoded audio at p50 ≤ 1.0 s and p95 ≤ 1.5 s, with 20 of 20 actions correct. The owner runs the 20-turn acoustic check from the README procedure. If 0.8 s is missed, report the per-stage breakdown.

### S18, voice devtools and safety check

- Add `@voice-toolkit/browser-sdk/devtools`, a panel that stays off unless the host enables it. For each turn it shows the transcript, the tool calls with their arguments, host results, proposal states and a stage waterfall. **Save as test** downloads a JSON scenario with the user text, screen context, recorded model replies, the expected calls and the final salon snapshot.
- A scenario runner replays saved files from `packages/salon-desk/test/scenarios/` in CI, and against local Qwen with `pnpm eval:local`. Write about 30 scenarios: reads, ambiguity, follow-ups, edits, declines, undo, conflicts, a stylist's forbidden write, a Lotus user asking for Maple data and the injected note.
- Add `checkManifest(manifest, handlers)` to action-server, run as `pnpm voice-check <module>`.
  - Errors: identity or tenant fields in model input, and writes without handlers.
  - Warnings: unbounded strings or arrays, destructive actions without undo, and writes without `prepare`.
  - It also runs an adversarial pack: extra identity fields, decisions on the worker route, double execution and stale revisions.
- Replace the board benchmark with salon flows, publish `bench/results/voice-salon-rx-9070-xt.json`, then remove the board sample.
- Gate: at least 95% of scenarios pass on local Qwen, a saved session replays in CI, the salon manifest has zero errors, and a bad fixture manifest produces each expected finding.

### S19, open-source packaging

- If no DECISIONS entry names the license (MIT or Apache-2.0), stop and ask the owner. Then add `LICENSE` and each package's `license`, `repository`, `files` and `engines` fields.
- Make the toolkit packages publish-ready; salon-desk stays private. A CI job packs them and installs the tarballs into a temporary app outside the workspace, which runs one text turn with a scripted model.
- Replace the PowerShell launcher with `scripts/demo.mjs` for Windows and Linux. It uses per-platform pinned assets checked by SHA-256 and has a `--scripted` mode that runs without models for CI.
- Add `openAiCompatibleModel({ baseUrl, apiKey, model, policy })` for adopters' own providers. It refuses to start unless the policy says the provider never trains on the data.
- Gate: a fresh clone runs `pnpm demo --scripted` on Linux and Windows CI and completes one turn, and the tarball install test passes.

### S20, hosted demo v2 and launch

- The Render service serves the salon desk with a fresh in-memory salon per page session and both mic modes. It runs one live session at a time; other visitors see a queue message. Each session is capped at five minutes and 12 turns.
- Read Groq's rate-limit headers. When the free quota is low or gone, say so in one sentence and show the video and local setup instead of failing silently.
- Record a new video of the move flow with synthetic speech, and rebuild the README quickstart on the salon template.
- Gate: a hosted synthetic move flow passes, and each session's Deepgram seconds and Groq tokens are recorded.
