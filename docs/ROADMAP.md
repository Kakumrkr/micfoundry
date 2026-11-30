# Roadmap

**Status:** S0–S12 done. **Current gate: S13, appointment actions.** Codex updates this line when it meets a gate.

Each session below lists what to build, the rules that bind it and its gate tests. A gate is the minimum. **Owner checkpoint** lines mark where Codex stops and asks the owner instead of guessing. Codex can split or merge sessions, but every session ends at a gate with `pnpm check` and CI green.

## Done

- **S0–S11:** repo setup, local benchmark, action contract, safe execution, acting as the user, name matching, text agent, push-to-talk voice, browser SDK, hands-free, hosted board demo, public benchmark and quickstart.
- **S12, salon data:** `packages/salon-desk` seeds two made-up salons into one in-memory `node:sqlite` database per page session on a fixed demo clock. Writes enforce the clock, hours, days off, diaries and record versions. Tests pin the seed fingerprint. [Fixture records](../packages/salon-desk/README.md#the-fixture)

## S13, appointment actions

- In action-server, add an optional `prepare(user, input)` handler hook that runs on `propose` and `revise` before anything is stored. It returns either `{ input, readBack, preview? }` or `{ clarify: { question, choices? } }`. The returned `input` is the canonical form that is shown, confirmed and executed. `clarify` stores nothing and goes back to the model as the tool result. Store `readBack` and `preview` with the revision and return them in `ExecutionStatus`. Document the hook in the action-server README.
- In `packages/salon-desk/src/actions.ts`, declare the six actions. The model passes phrases. `prepare` and the read handlers resolve them with `resolveName`, `selectRecord` and `resolveDateTime` against `data.now` and the salon's zone:
  - `listAppointments {day?, staffName?, clientName?, time?}`: `day` defaults to today. It returns up to 20 rows `{id, time, client, staff, service}` in display order, plus `choices` when several match.
  - `findOpenSlots {day, serviceName, staffName?, after?}` returns up to 5 `{staff, time, startsAt}` that pass `checkSlot`.
  - `lookupClient {name}` returns one client with phone and note, `choices`, or `unmatched`.
  - `moveAppointment {appointmentId, day?, time, staffName?}` prepares `{appointmentId, version, startsAt, staffId}`.
  - `createBooking {clientId, serviceName, day, time, staffName?}` prepares `{clientId, serviceId, staffId, startsAt}`.
  - `cancelAppointment {appointmentId}` prepares `{appointmentId, version}`.
- A read-back is one sentence a speaker can say, in the salon's zone, for example “Move Priya Sharma's 3 PM haircut with Alex Rivera to 4 PM today?” A preview is `{ kind: "appointment", before, after }` with display-ready fields.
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

## S14, conversation memory

- Add `packages/agent-core/src/conversation.ts` with `createConversation({ budgetTokens })`, one per voice room session. It keeps the user and assistant turns, each tool call with its result, the choices last offered and the pending proposal. The room drops it on disconnect, so a reload starts fresh.
- `runTextTurn` takes the conversation's messages, including tool messages, and returns the messages it added. The host may pass a short `context` (salon, today's date, the user's name) for the system message.
- Count tokens from the provider's usage when it returns it, otherwise as characters ÷ 4. Over budget, drop the oldest whole turns. Never split a tool call from its result, and always keep the pending proposal and offered choices. Budgets are 2,500 prompt tokens hosted and 6,000 local. Record prompt tokens per request in the turn trace.
- Add a typed-utterance message from browser to worker that runs the same turn without speech recognition. S16 uses it for typing and suggestion chips.
- Gate: recorded replays in CI and `pnpm eval:local` on Qwen, against the salon host:
  - “Move Priya's 3 PM to 4” asks which Priya. “Sharma” gives the read-back for `a05` at 4 PM.
  - “Actually 4:30” gives the overlap reason and a suggested slot.
  - “What about tomorrow?” keeps the client and service, and “and cancel her Friday one” resolves `a22`.
  - A typed turn and a spoken turn produce the same tool calls.
  - A new conversation remembers nothing from the last one.

## S15, spoken confirmation and undo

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

## S16, the salon desk: a grand demo

The demo should look and feel like calm, premium salon software that happens to listen, polished enough that a stranger shares the video. Build it in `packages/salon-desk/demo/` with the browser SDK, plain ES modules or `tsc` output, hand-written CSS and inline SVG. Use no framework, bundler, icon set or web font package.

- **Replay transport and scripted mode.** Add `createReplayTransport(recording)` to the browser SDK. It implements `VoiceTransport` and plays recorded worker packets and reply audio on their original timeline. `pnpm demo:scripted` serves the salon page with scripted flows and needs no models, LiveKit or keys. Use it for UI work, screenshots, CI and, in S20, the public replay.
- **Screenshots for Codex.** `pnpm shot` drives headless Chrome through `scripts/bench/chrome.mjs`. It writes PNGs to `.notes/shots/` for every state below at 1440×900 and 768×1024, in light and dark themes. `pnpm shot --check` fails on console errors, controls without accessible names, text contrast below 4.5:1 (3:1 for large text), or animation under reduced motion. Follow the `ui-review` skill for every page change.
- **Layout.** A top bar holds the salon name, “Demo day: Monday 7 December”, the signed-in user and role, a salon and role switcher, a theme toggle and an **Under the hood** toggle. The calendar has a column per bookable staff member from 9 AM to 6 PM on a 15-minute grid, with a current-time line, day tabs for the demo week and staff colour chips. The assistant panel holds the voice orb, captions, the confirmation card and a **Type instead** box.
- **Voice orb.** An SVG or canvas ring driven by the microphone and reply audio levels through Web Audio. Its states are idle, listening, thinking, speaking and waiting for a yes, each with its own colour, motion and status text announced to screen readers.
- **Captions.** Chat bubbles that fill in as text streams. Read-backs highlight the exact client, time and staff fields.
- **Ghost preview and the move.** While a proposal waits, the original block fades and a dashed ghost appears at the new time. On execution, the block glides to its new slot (FLIP animation, under 400 ms), then pulses once. The card shows before → after, “Say yes or tap Confirm”, and a check mark when done. A toast with a 30-second countdown ring offers “Say ‘undo that’ or tap Undo”.
- **Under the hood.** A side panel shows the safety timeline as it happens: heard, records resolved, proposal created (with its revision), waiting for your yes, executed once (with its request key), undo open. Below it, per-turn latency bars by stage. The panel shows only events that actually happened, never invented ones.
- **Guided play.** On first visit, a skippable three-step intro: connect the microphone, say “Move Priya's 3 PM to 4”, say yes. Context-aware **Try saying** chips run as typed turns, including:
  - the full move flow
  - “What's on Jordan's Wednesday?” (a day off)
  - a stylist trying to cancel (refused and explained)
  - switching to Lotus Lane and asking for Maple's diary (refused)
  - “Read Tom Becker's note” (read aloud as data; nothing changes)
- **States.** Design each one: connecting, microphone denied, reconnecting, provider unavailable, free quota used up, session time left (hosted), and an empty day. Reset restores the seed and clears memory, with a confirmation.
- **Quality bar.**
  - Keyboard: everything works from the keyboard, and Space holds to talk.
  - Motion: reduced motion turns animation off.
  - Size: page JavaScript stays under 150 KB gzipped, not counting the LiveKit client.
  - Layout: nothing overflows from 768 to 1920 pixels wide.
  - Assets: screenshots stay under 300 KB each.
- `pnpm demo` opens the salon desk with live voice. The board stays reachable at its own path until S18.
- Gate tests:
  - In scripted mode in CI, each Try saying flow ends with the expected calendar, card and timeline, and `pnpm shot --check` passes.
  - A synthetic live-voice run on the owner's PC completes the full move flow: the question, the answer, the ghost, a spoken yes, the glide and the undo toast. A tap and a decline also pass.
- **Owner checkpoint:** commit the approved screenshot set to `docs/media/` only after the owner approves the look. S17 does not start before that.

## S17, streaming replies

- `VoiceSpeech.synthesize` returns an async iterable of audio chunks. The room sends each chunk as it arrives, and an interruption stops the whole pipeline.
- Stream model text into a sentence splitter and start synthesis immediately. It releases the first clause at punctuation after at least three words and never splits inside a number, time or abbreviation. Host read-backs skip the model.
- Tune Kokoro's thread count and first-chunk length, and record each setting tried with its timing.
- Hosted: Deepgram streaming recognition over Node's WebSocket, and Aura audio sent as it streams. Hands-free online uses a worker-side level gate with 300 ms of pre-roll, so silence never reaches Deepgram. It mutes after 60 s idle.
- Gate: `pnpm bench:voice` on the RX 9070 XT publishes clip end to decoded audio at p50 ≤ 1.0 s and p95 ≤ 1.5 s, with 20 of 20 actions correct. If 0.8 s is missed, report the per-stage breakdown.
- **Owner checkpoint:** the owner runs the 20-turn acoustic check from the README procedure and gives Codex the timings to publish.

## S18, voice devtools and safety check

- Add `@voice-toolkit/browser-sdk/devtools`, a panel that stays off unless the host enables it. For each turn it shows the transcript, the tool calls with their arguments, host results, proposal states and a stage waterfall. **Save as test** downloads a JSON scenario with the user text, screen context, recorded model replies, the expected calls and the final salon snapshot. The same file can drive the replay transport.
- A scenario runner replays saved files from `packages/salon-desk/test/scenarios/` in CI, and against local Qwen with `pnpm eval:local`. Write about 30 scenarios: reads, ambiguity, follow-ups, edits, declines, undo, conflicts, a stylist's forbidden write, a Lotus user asking for Maple data and the injected note.
- Add `checkManifest(manifest, handlers)` to action-server, run as `pnpm voice-check <module>`.
  - Errors: identity or tenant fields in model input, and writes without handlers.
  - Warnings: unbounded strings or arrays, destructive actions without undo, and writes without `prepare`.
  - It also runs an adversarial pack: extra identity fields, decisions on the worker route, double execution and stale revisions.
- Replace the board benchmark with salon flows, publish `bench/results/voice-salon-rx-9070-xt.json`, then remove the board sample.
- Gate: at least 95% of scenarios pass on local Qwen, a saved session replays in CI, the salon manifest has zero errors, and a bad fixture manifest produces each expected finding.

## S19, open-source packaging

- **Owner checkpoint:** before any change, propose three project names. Check each for free npm scope and package names, a free GitHub repository name and no clash with a well-known project. Ask the owner to pick one, and to pick MIT or Apache-2.0. Record both in DECISIONS.
- Rename the packages to the chosen scope. Add `LICENSE` and each published package's `license`, `repository` (with `directory`), `homepage`, `bugs`, `keywords`, `files`, `engines`, `exports` with types and `sideEffects: false`. Salon-desk stays private.
- Each published package's README starts with install, a minimal working example and links to the docs. Exported functions carry short JSDoc comments.
- A CI job packs the packages, checks that each tarball holds only `dist`, the README, `LICENSE` and `package.json`, installs the tarballs into a temporary app outside the workspace and runs one text turn with a scripted model.
- Replace the PowerShell launcher with `scripts/demo.mjs` for Windows and Linux. It uses per-platform pinned assets checked by SHA-256, and `pnpm demo --scripted` runs without models.
- Add `openAiCompatibleModel({ baseUrl, apiKey, model, policy })` for adopters' own providers. It refuses to start unless the policy says the provider never trains on the data.
- Gate:
  - On Linux and Windows CI, a fresh clone runs `pnpm demo --scripted` and completes one turn, and the tarball install test passes.
  - `npm publish --dry-run` succeeds for every published package.

## S20, live demo, replay demo and video

- **Live demo on Render.** It serves the salon desk with a fresh in-memory salon per page session and both mic modes. It runs one live session at a time; other visitors see a queue message. Each session is capped at five minutes and 12 turns. Read Groq's rate-limit headers. When the free quota is low or gone, say so in one sentence and offer the replay.
- **Replay demo on GitHub Pages.** It is free, never runs out of quota and is always warm. `pnpm build:pages` builds a static site with the salon page, the replay transport and three recorded sessions: the full Priya move, Tom Becker's note and a stylist's refused cancel. A Pages workflow deploys it from `main`. Recordings come from a local run with synthetic voices for both sides, in a codec browsers decode natively, under 5 MB in total.
- **Video.** Record a 60–90 second video of the move flow with the Under the hood panel open. Publish it as a release asset, and make a 10-second GIF under 4 MB for the README.
- Gate:
  - A hosted synthetic move flow passes, and each session's Deepgram seconds and Groq tokens are recorded.
  - The Pages build replays all three sessions in headless Chrome with no console errors.
- **Owner checkpoint:** the owner decides whether the live demo is public with the queue or stays invite-only, and approves the video, the GIF and the replays.

## S21, open-source launch

Make the repository look and work like a mature open-source project. Change the doc policy in `scripts/check-docs.ts` and its test in the same commit, with one DECISIONS entry.

- **README as the landing page**, at most 250 lines:
  - the GIF, a one-line pitch and badges for CI, license, npm version and Node
  - buttons for the replay and the live demo
  - why it exists, through the four signature features, each with a screenshot
  - a five-minute quickstart, a Mermaid diagram of how it works and the safety rules in plain words
  - the benchmark table from the results files, an honest comparison with plain tool calling, and links to the roadmap, contributing and the license
- Move the design brief, decisions table, invariants, stack and risks to `docs/ARCHITECTURE.md`, and the benchmark method to `docs/BENCHMARKS.md`. Keep `PROJECT.md` and the roadmap.
- **Community files:**
  - `CONTRIBUTING.md`: setup on Windows and Linux, `pnpm check`, scripted mode, how to add an action, an adapter or a scenario, PR expectations and the invariants reviewers enforce.
  - `CODE_OF_CONDUCT.md`: Contributor Covenant 2.1 with attribution.
  - `SECURITY.md`: private vulnerability reporting. In scope are any path to a write without a yes, cross-tenant access, double execution and data-policy bypass.
  - `CHANGELOG.md` in Keep a Changelog form.
- **`.github/`:**
  - issue forms in YAML (bug, feature, config) and `pull_request_template.md` with the check and invariant list
  - `CODEOWNERS`
  - `dependabot.yml` for npm and Actions, weekly and grouped
  - a CodeQL workflow
  - a release workflow: on a `v*` tag it runs `pnpm check`, publishes with npm provenance through trusted publishing (no stored token) and creates the GitHub Release from the changelog
- **Release hygiene:** semantic versions from `0.1.0`, packages versioned together, and a script that checks relative links and anchors in every Markdown file.
- **Launch kit** in `.notes/launch/`, not committed:
  - a Show HN post, an r/LocalLLaMA post on the local-first AMD Vulkan angle, an X and LinkedIn thread and a dev.to article outline
  - a 1280×640 social preview image in `docs/media/`
  - ten drafted good-first issues
- **Owner checkpoint:** Codex prepares the exact `gh` commands and the owner runs or approves them. They cover:
  - the repository description, homepage, topics and social preview
  - Discussions, private vulnerability reporting and secret-scanning push protection
  - branch protection that requires CI on `main`, squash merges only, and the npm org with trusted publishing
  - the `v0.1.0` tag, the issues and the posts
- Gate:
  - On Linux and Windows CI, a script runs the README quickstart commands in scripted mode from a fresh clone.
  - The link check passes and every community file exists.
  - The release workflow passes a dry run.

## Owner checkpoints

1. S16: approve the salon desk screenshots.
2. S17: run the 20-turn acoustic check.
3. S19: choose the project name, npm scope and license.
4. S20: decide live-demo access, and approve the video, GIF and replays.
5. S21: apply repository settings, create the npm org, approve the `v0.1.0` release and the launch posts.
