# Roadmap

**Status:** S0–S21 complete. MicFoundry `v0.1.0` is public.

Each completed session records what shipped and links to the checks that verified it.

## Done

- **S0–S11:** repo setup, local benchmark, action contract, safe execution, acting as the user, name matching, text agent, push-to-talk voice, browser SDK, hands-free, hosted board demo, public benchmark and quickstart.
- **S12, salon data:** `packages/salon-desk` seeds two made-up salons into one in-memory `node:sqlite` database per page session on a fixed demo clock. Writes enforce the clock, hours, days off, diaries and record versions. Tests pin the seed fingerprint. [Fixture records](../packages/salon-desk/README.md#the-fixture)
- **S13, appointment actions:** The salon host offers six permission-scoped actions with local-time resolution, recorded read-backs and previews, version-checked changes and undo. [Salon gate tests](../packages/salon-desk/test/actions.test.mjs) · [Journal compatibility test](../packages/action-server/test/execution.test.mjs)
- **S14, conversation memory:** Each room remembers turns, tool results, choices and a pending proposal until disconnect. Typed and spoken turns share the tool loop. Recorded replays and `pnpm eval:local` verify the two Priyas, the 4 PM proposal, the conflict and checked alternative, tomorrow's haircut, Friday's cancellation proposal and a fresh session. [Salon conversation tests](../packages/salon-desk/test/conversation.test.mjs)
- **S15, spoken confirmation and undo:** The opted-in browser forwards voice or tap decisions for the exact displayed revision through the trusted host route. An edit needs a new yes, “maybe” repeats the read-back once, and an interruption before playout finishes leaves the booking unchanged. History reads back completed changes from the journal, and confirmed undo restores `a05` to 3 PM. [Salon decision tests](../packages/salon-desk/test/decisions.test.mjs)

- **S16, the salon desk:** The diary shows host previews, confirmed moves and timed undo. Guided scripted and live voice modes exercise the same host. Chrome verifies the guided flows and accessibility, and the RX 9070 XT run verified spoken confirmation, tap confirmation and decline. [Approved screenshots](media/) · [Scripted Chrome gate](../scripts/shot/shot.mjs) · [Local live gate](../scripts/shot/live.mjs)

- **S17, streaming replies:** Model clauses and hosted speech stream to playback with interruption support, and the hosted mic opens recognition on detected speech. Local KittenTTS and short Qwen 9B board selections reached 817 ms p50 and 915 ms p95 on the RX 9070 XT with 20 of 20 actions correct. The owner accepted one acoustic recording with seven command-and-reply pairs including the warm-up. [Browser trials](../bench/results/voice-s17-compact-rx-9070-xt.json) · [Acoustic timings](../bench/results/voice-s17-acoustic-rx-9070-xt.json)

- **S18, voice devtools and safety check.** Opt-in turn inspection and Save as test replay through the browser SDK and CI. Local Qwen passed 32 of 33 salon scenarios (97.0%). The salon manifest had zero errors, the bad manifest produced every expected finding, and four route checks passed on the real practice store. The salon replaced the local board sample and scored 20 of 20 with first decoded audio at 1,551 ms p50 and 2,198 ms p95. [Saved session](../packages/salon-desk/test/saved-session.test.mjs) · [Scenario pack](../packages/salon-desk/test/scenarios.test.mjs) · [Manifest tests](../packages/action-server/test/manifest-check.test.mjs) · [Salon benchmark](../bench/results/voice-salon-rx-9070-xt.json)

- **S19, open-source packaging.** MicFoundry uses the `@micfoundry` scope and MIT. The Node launcher checks the pinned live assets by SHA-256, and the provider adapter requires a never-train declaration. Fresh Linux and Windows checkouts completed a scripted salon turn, inspected all three archives, installed them in a separate app, completed a turn against the real salon database and journal, and passed all three npm publish dry runs. [CI evidence](https://github.com/Kakumrkr/micfoundry/actions/runs/47158808683) · [Packaging check](../scripts/check-pack.mjs) · [Provider tests](../packages/agent-core/test/openai-compatible.test.mjs)

- **S20, live salon, replays and video.** Render serves the invite-only salon with push-to-talk and hands-free, a fresh diary, one live slot and a five-minute, 12-turn allowance. A deployed Chrome run rejected an uninvited join, queued a second visitor and moved Priya’s booking once after confirmation. The matching Render log recorded 5.62 seconds of recognition, 7.88 seconds of synthesis and 2,979 Groq tokens. All three public Pages replays decoded their audio with zero console errors. The approved 66-second dark-theme video is a release asset, and the 10-second GIF is in the README. [Render evidence](../bench/results/salon-render-s20.json) · [Pages workflow](https://github.com/Kakumrkr/micfoundry/actions/runs/47171977347) · [Video release](https://github.com/Kakumrkr/micfoundry/releases/tag/session-20-demo)

- **S21, open-source launch.** MicFoundry has public contributor and security docs, verified Markdown links, a social preview, required CI, and ten starter issues. Fresh Linux and Windows checkouts ran the README quickstart, and the release dry run passed. GitHub Actions published `v0.1.0` with npm provenance. A fresh app installed all three packages and replayed a turn against the real salon host and journal. [CI evidence](https://github.com/Kakumrkr/micfoundry/actions/runs/47378127298) · [Link and community check](../scripts/check-links.mjs) · [Release dry run](https://github.com/Kakumrkr/micfoundry/actions/runs/47378127436) · [Release](https://github.com/Kakumrkr/micfoundry/releases/tag/v0.1.0) · [Starter issues](https://github.com/Kakumrkr/micfoundry/labels/good%20first%20issue)

## Owner checkpoints

1. S16: approved the [salon desk screenshots](media/).
2. S17: accepted [one acoustic recording](../bench/results/voice-s17-acoustic-rx-9070-xt.json).
3. S19: chose MicFoundry, `@micfoundry` and MIT.
4. S20: approved invite-only live access, public replays, the dark-theme video and the README GIF.
5. S21: approved repository settings, the npm organization, the `v0.1.0` release, starter issues, and announcement drafts.
