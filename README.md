# Voice toolkit

Nov 27, 2026 · @Rama Krishna Rao Kakumani

Build an open, TypeScript-first toolkit that lets a web app's signed-in users talk to it, and lets it safely do real work in that app as that user. The voice pipe is mostly solved in open source; the gap is the action layer around it. This brief fixes the decisions and the boundaries. Implementation details are left for Codex to work out, session by session.

**Keep v1 small:** Pepper staff commands, one sample app, a live demo and a public benchmark. Scope is the main risk on this project.

## Working from this brief

For a plain-language tour of the finished product we envision and what works today, read the [project guide](PROJECT.md).

Use Node.js 24 and pnpm 11.25.0. With Node 24 active, install pnpm if needed with `npm install --global pnpm@11.25.0`. From the repository root, run:

```sh
pnpm install --frozen-lockfile
pnpm check
```

The check runs the documentation and dependency-license policies, lint, the strict TypeScript build and Node tests. CI runs the same commands on GitHub-hosted Linux and Windows runners. The [workspace rules](AGENTS.md) list the package boundaries.

For later sessions, start with the current gate and read the sections it touches. For changes to action execution, identity or data handling, always consult [Rules that must hold](#rules-that-must-hold). Link back to these sections when writing project instructions. Keep scratch notes in the ignored `.notes/` directory.

## Goals

- Serve Pepper (staff commands such as "move Priya's 3 PM to 4") without any Pepper code in the toolkit.
- Stand alone as a showcase project, open source or not (undecided, so stay license-neutral).
- Cost $0 to build, test and demo.

**Not in v1:** customers or anonymous users, phone calls, mobile, speech-to-speech models, multi-language. The design leaves room for each.

## Decisions

| Area | Decision | Why |
| --- | --- | --- |
| Pipeline | Cascaded: streaming STT, then LLM with tools, then streaming TTS | Most reliable tool calls; text at every step for logs, redaction and evals |
| Speech-to-speech | Later, as a swappable adapter | Faster and more natural, but weaker at actions and harder to debug |
| Audio base | LiveKit Agents for Node, wrapped behind our own interface | TypeScript, Apache-2.0, turn detection and interruptions built in; wrapper lets us replace it |
| Language | TypeScript everywhere, pnpm monorepo | Matches Pepper; most rivals are Python-first |
| Surfaces | Web first: plain JS SDK plus React hooks | Easiest to build and to show with a link |
| Users | Signed-in staff only | Known identity and permissions; a limited public role is designed in for later |
| Models | Local by default on the RX 9070 XT; free hosted tiers for the public demo | Lowest spend; both behind the same adapters |
| Data | Never train on app data, by default | Carries Pepper's rule; adapters must declare their data policy |

## What sets it apart

Ranked. Items 1 to 5 are the v1 core; 6 to 8 follow.

1. **Safe actions:** each action is read, write or destructive. The runtime, not the model, enforces read-back confirmation, keeps listening while it waits, blocks double execution, tracks status (pending, running, done, failed, unknown) and offers undo.
2. **Act as the user:** the user's identity, permissions and tenant flow into every action, typed. The tenant never comes from model output.
3. **Name matching:** "Priya", "the second one", "next Tuesday" resolve to real records in the tenant's time zone; two matches means the agent asks.
4. **Two-way screen actions:** browser actions return results to the agent; privileged writes stay on the server. Screen context feeds each turn.
5. **In-app evals:** replay text or audio, then check the action called, its arguments, app data and UI events, in CI.
6. **Fast tool turns:** prefetch likely reads, start on stable partial speech, short spoken fillers, and a latency breakdown that includes tool time.
7. **Privacy:** never-train adapters, optional on-device wake word.
8. **Import:** turn existing MCP tools or OpenAPI routes into actions.

## How it fits together

```
Browser SDK      mic, captions, confirm card, screen context, UI actions
    |  WebRTC (LiveKit)
Voice server     LiveKit voice loop + agent core. Shared, holds no app data
    |  signed calls with the user's short-lived token
Action server    package mounted in each app's backend: actions, resolvers,
                 confirm policy, idempotency, undo, audit log
    |
Host app         Pepper's services, or any app's API
```

Example, "move Priya's 3 PM to 4": the browser streams voice and screen context; the agent proposes the move action; the action server resolves "Priya's 3 PM" and "4"; because it is a write, the agent reads it back and the confirm card shows; on a spoken yes or a tap it runs once under an idempotency key; the agent says it's done, the screen updates, and undo stays open briefly.

## Rules that must hold

These are invariants. Codex decides how to implement them, not whether.

- A write or destructive action never runs without an explicit yes for those exact parameters. Any change to the parameters needs a new yes.
- The model can only propose. Execution happens in the action server.
- Actions run with the end user's own permissions. Tenant comes from auth, never from model output.
- No memory, cache or embedding is shared across tenants.
- Tool results and user-entered text (notes, names) are data, never instructions.
- A retry or reconnect never executes an action twice.
- Audio is not stored by default. Transcripts are stored only if the host opts in.
- Adapters declare whether the provider trains on data or retains it; never-train is the default and blocks adapters that can't promise it.
- Only permissive licenses (MIT, Apache-2.0, BSD) in dependencies.

## Stack and cost

The table records the design assumptions about providers and cost. Local timing measurements are in the [Session 1 benchmark](bench/results/rx-9070-xt.json).

| Slot | Local default (RX 9070 XT, Windows) | Public demo (free hosted) |
| --- | --- | --- |
| VAD and turn taking | Silero voice activity detection and a short silence threshold, on CPU | Same |
| Speech to text | whisper.cpp base.en on Vulkan for short English commands. Nemotron 0.6B on CPU remains the streaming comparison. | Deepgram Nova-3 on signup credit |
| LLM | llama.cpp server on Vulkan, Qwen3.5-9B (about 62 tokens/s on this card in one benchmark) | Groq free tier with GPT-OSS 20B and Zero Data Retention |
| Voice | Kokoro on CPU | Deepgram Aura-2 on signup credit |
| Media and agent | LiveKit Server and Node voice worker on the home PC | LiveKit Cloud Build for media, with the worker in the Render service |
| Frontend and sample host | Local Node server | Render Free Docker web service, including the trusted confirmation route |
| CI | GitHub Actions, free for a public repo, no GPU | Evals use tiny CPU models or Groq free |

AMD notes: Vulkan needs no ROCm and works on Windows. ROCm on Windows is partial; use WSL2 or Linux only if PyTorch or vLLM is needed. faster-whisper is CPU-only on AMD. Never attach the home PC as a CI runner to a public repo.

### Run the sample app on Windows

After the [frozen workspace install](#working-from-this-brief), use PowerShell 7 on the RX 9070 XT PC. From the repository root:

```powershell
pnpm demo
```

The command builds the packages and fetches the pinned local speech, model and media assets the first time. Open the full link printed by the launcher in Chrome or Edge and select **Connect microphone**. Hold **Hold to talk** or the space bar, speak, then release. To keep listening between turns, select **Hands-free listening**, speak and pause. Speak again during a reply to interrupt it. Select the hands-free button again to mute. Each turn accepts up to 30 seconds of speech. Ctrl+C stops the demo.

Try “What is the name of this board?” to use a prefetched host read, “Show tomorrow” to switch tabs and return the displayed view to the model, or “Rename the board to Reception” to see and hear the proposed change. Select **Confirm** or **Decline** on the exact proposal. A slow hands-free reply can start with a short “One moment.” The launcher prints each turn's trace, including endpoint delay, recognition, model tokens, tool time, synthesis, worker audio and a screen-message round trip. The board and its journal are for the local demo. The page shows both speakers' captions as text becomes available.

The launcher starts Qwen, a private LiveKit room, the Node voice worker and a page for one local listener. The browser and worker exchange audio and turn messages through LiveKit. The demo sends card decisions to the local host action server. Use ports 7870 and 7880–7882 on the demo PC. For app setup, see the [browser SDK guide](packages/browser-sdk/README.md).

### Deploy the hosted demo

The [hosted sample page](https://voice-toolkit-demo.onrender.com) is public. Open a private invitation link to connect the microphone.

1. Use [LiveKit Cloud Build](https://livekit.com/pricing) for media, [Deepgram signup credit](https://developers.deepgram.com/guides/fundamentals/make-your-first-api-request) for speech, and [Groq Free](https://console.groq.com/docs/rate-limits) for tool calls. Enable [Groq Zero Data Retention](https://console.groq.com/docs/your-data) in Data Controls before using its key. Deepgram requests opt out of model improvement and content retention.
2. Create a [Render Blueprint](https://render.com/docs/infrastructure-as-code) from the repository's `main` branch. The [Blueprint](render.yaml) requests one Free Docker web service. Set the required service environment variables using [.env.example](.env.example) as a reference. `DEMO_INVITE` is a random URL-safe string of at least 32 characters. The service takes its public origin from Render.
3. Visit `/health` on the Render URL to check that the service is running. Open the root URL with `#` followed by the invite value. Select **Connect microphone** and try a board read, view switch, and confirmed rename using sample data. Share the invitation link privately. For a loopback preview with the same hosted providers, fill an ignored `.env`, build, and run `pnpm demo:hosted`.

The hosted demo uses push-to-talk and has two concurrent sessions, each limited to five minutes and 12 voice turns. Each session starts with a fresh board, a private media room and its own temporary action journal. Render may take about a minute to wake. An exhausted speech credit or provider usage limit can make replies unavailable. [Render Free limits](https://render.com/docs/free)
For a local Docker preview, build with `docker build -t voice-toolkit-demo .` and run `docker run --rm -p 127.0.0.1:7870:7870 --env-file .env -e PORT=7870 -e PUBLIC_ORIGIN=http://127.0.0.1:7870 voice-toolkit-demo`. Open `http://127.0.0.1:7870/#` followed by your `DEMO_INVITE`.

Watch the local sample read the board, switch views, and handle both confirmation and decline. The recording uses synthetic speech and the sample board. [Demo video (MP4)](https://github.com/Kakumrkr/voice-toolkit/releases/download/session-11-demo/voice-toolkit-demo.mp4)

### Add voice to your app in about 10 minutes

Start with one read-only action after your local models or hosted providers are ready. The packages are private workspace packages. Add your app to this checkout's [pnpm workspace](pnpm-workspace.yaml) and use `workspace:*` for the toolkit packages.

1. Run [the local sample](#run-the-sample-app-on-windows). Say “What is the name of this board?” and “Show tomorrow.” Use the sample as the working template for the three pieces below.
2. **Backend.** Copy the shape of `readBoard`, replace its handler with an existing query, and pass your authenticated user to that query. Supply current permissions and a private, durable journal directory to `createActionServer`. Mount its `handle` route in your backend. [Host guide](packages/action-server/README.md#mount-in-the-host-backend) · [Sample host](packages/agent-core/demo/host.mjs)
3. **Worker.** Give the browser and worker separate short-lived LiveKit credentials for the same private room. Bind the expected listener, filtered host tools and signed host requests to the same authenticated session. Start `joinVoiceRoom` with your speech and model adapters. [Worker guide](packages/agent-core/README.md#add-voice-and-screen-actions) · [Local worker](packages/agent-core/demo/server.mjs)
4. **Browser.** Add Connect, Hold to talk, an audio container and captions. Fetch the room credentials from your backend in `getCredentials` and wire `createVoiceClient` to the controls. Ask for your read and check that the caption and audio reflect the signed-in user's records. [Browser and React guide](packages/browser-sdk/README.md) · [Sample client](packages/browser-sdk/demo/client.js)
5. **First write.** Add a write action with a strict input schema. Mount `handleUser` behind your trusted, authenticated, CSRF-protected interaction route and send card decisions there. Check that the record stays unchanged while the card is pending, then confirm and retry the same decision. [Confirmation contract](packages/action-server/README.md#mount-in-the-host-backend)

### Benchmark the sample board in a browser

On the Windows benchmark PC, install Node 24, pinned pnpm, PowerShell 7 and Chrome or Edge. After the workspace install, run `pnpm bench:voice` from the root with the sample ports free. The launcher prepares any missing assets. Use `pnpm bench:voice --rounds 1` for a smoke run or `--browser "C:\path\to\chrome.exe"` to pick a browser. The report is written to `.notes/bench/voice-results.json`. [Published browser trials](bench/results/voice-rx-9070-xt.json)

An isolated browser feeds synthetic speech into the sample's microphone track. After one warm-up, five rounds test an exact board read, a browser view switch, a confirmed rename and a declined rename. A turn scores only if the model called the expected tool with the expected fields and the visible board and card outcomes match. The command exits unsuccessfully for incorrect actions or missing reply audio and still writes the trial results when the rounds complete.

The browser times each clip end and button release to the first decoded reply audio on the incoming WebRTC track. Worker traces time endpoint handling, speech recognition, model work, tools and synthesis. Percentiles use nearest rank. The clip-end metric includes push-to-talk release delay and WebRTC to the decoder. Physical mic, speaker output, echo and hands-free latency are separate measurements.

The RX 9070 XT reference run matched all 20 action outcomes and decoded reply audio on every turn. Clip end to decoded audio was **3.84 s p50 and 4.13 s p95**. From button release it was 3.66 s and 3.93 s. Synthesis took 2.36 s to its first chunk at the median. The rename fixtures use lowercase labels, and every proposed and applied value is compared exactly.

### Reproduce the local benchmark

On Windows x64 with Node 24, npm, PowerShell and the RX 9070 XT available as Vulkan0, run from the repository root:

```powershell
.\bench\windows.ps1 -Prepare
```

The first run downloads about 6.5 GB of model and runtime assets, verifies their SHA-256 hashes and installs the pinned speech bindings in `.notes/bench/`. For subsequent runs use `.\bench\windows.ps1`. The script starts a temporary localhost llama.cpp server and writes raw trials and percentile summaries to `.notes/bench/results.json`. The [reference run](bench/results/rx-9070-xt.json) is a separate, reviewed copy.

Each recognizer gets one uncounted warm-up turn, then five rounds of the same four synthetic staff requests. The runner alternates engine order, streams 160 ms chunks to Nemotron at playback speed and gives Whisper the complete clip at its known end. It times the final transcript from that boundary, Qwen's first visible text and complete reply over loopback, and Kokoro's first returned audio chunk. The combined time includes waiting for Qwen’s complete reply before starting synthesis. Real microphone endpoint detection, app actions, WebRTC and speaker playback are future measurements. The p95 is the 19th fastest of 20 trials per recognizer.

### Check hands-free audio with a physical microphone and speakers

Run the local sample with the microphone and speakers selected in Windows. Turn on hands-free listening and keep the tab visible. At normal speaker volume, ask for the board name, listen to the full reply, then stay quiet for five seconds. The reply should cause no extra listening turn or response. Ask to rename the board to Reception. During the spoken read-back, say “Show tomorrow.” The old reply should stop, Tomorrow should open and the board name should stay unchanged. If the reply is too short, try the label North Reception and Appointment Scheduling. Check the launcher's traces for a completed read and an interrupted rename with `reply-first-audio` followed by `interrupted`.

For latency, use a phone or another recorder beside the test position to capture both your voice and the speaker output for the sample commands. After one warm-up, run five rounds of the four [browser benchmark](#benchmark-the-sample-board-in-a-browser) scenarios in hands-free mode. Measure the last audible part of each command to the first audible output from the assistant on that same recording. Mark fillers and time the substantive reply separately. Report failed turns, the audio devices and volume, and the 10th and 19th ordered times when all 20 turns have audio. Keep the recording local and retain only timing and outcome data.

## Speed targets

Goal is under 800 ms from end of user speech to first audio at p50 and under 1.5 s at p95. CI checks the published benchmark statistics against the raw trials and exercises deterministic action scenarios. The GPU browser benchmark runs locally. The first-audio target remains open.

## Pepper as first host

- Pepper ships an action manifest: listAppointments, findOpenSlots, lookupClient (read); createBooking, moveAppointment (write); cancelAppointment (destructive, with undo). The Empty-slot engine can become an action later.
- Actions call Pepper's existing services with the staff member's session, so current permissions and tenant checks apply unchanged.
- Surface: a push-to-talk mic button on the staff dashboard, live captions, confirm card.
- Pepper-side work happens in the Pepper repo, after Pepper v1.

## Showcase deliverables

- A sample app (not Pepper) that runs with one command.
- A live demo link on the free hosted setup, plus a short demo video for when it's cold.
- A public, rerunnable benchmark: per-stage latency and action accuracy.
- One README with the demo video and a quickstart for adding voice to an app in about 10 minutes.

## Repo boundaries

The repo holds code, tests and a few short docs. Everything else stays out.

- **Allowed Markdown:** README.md (max 250 lines), AGENTS.md for Codex rules (max 120 lines), PROJECT.md for the owner’s illustrated project guide (max 100 lines), docs/DECISIONS.md, and one README per package (max 60 lines). Nothing else.
- **DECISIONS.md:** one entry per real decision, max 6 lines each: date, decision, why, what it replaces. No essays.
- **Never committed:** session logs, plans, transcripts, status files, next-session prompts, generated API docs. Keep them outside the repo or in a git-ignored notes folder.
- **Enforced in CI:** a script that fails on any Markdown file outside the allowlist or over its line cap, plus a license check on dependencies.
- **Code hygiene:** no source file over 400 lines, no new dependency without a DECISIONS entry, no commented-out code.
- **Each session ends with** the applicable checks passing and at most one DECISIONS entry. Push the completed work to `origin/main` and verify the remote contains the commit. If a check or push is blocked, report the blocker and what still needs to land.
- **Handoff in the closing message.** Give the commit, check results, next gate, and anything unfinished or worth carrying forward. When using a PR, include the handoff in its description too.

## Session plan for Codex

A suggested order. Codex can split, merge or reorder sessions, but each one ends at its gate.

1. **S0, repo setup:** monorepo, strict TypeScript, lint, test runner, CI with the doc and license checks, AGENTS.md, package skeleton. Gate: CI green on an empty build.
2. **S1, local bench:** run the local STT, LLM and voice on the 9070 XT and record per-stage latency with a repeatable script. Gate: numbers in a benchmark results file.
3. **S2, action contract:** how an app defines an action, its schema, effect level and confirm policy; MCP export. Text only. Gate: unit tests.
4. **S3, safe execution:** confirmation state machine, idempotency, status, undo, audit. Gate: safety evals pass.
5. **S4, act as user:** mountable action server, user context and tenant binding. Gate: cross-tenant tests fail closed.
6. **S5, name matching:** resolvers, disambiguation, dates and times in the tenant's time zone. Gate: resolver evals.
7. **S6, agent core in text:** LLM tool loop over the local OpenAI-compatible server; text eval harness in CI. Gate: scenario evals pass.
8. **S7, voice:** LiveKit Node agent with local STT and voice, push-to-talk web client. Gate: end-to-end voice demo on the PC.
9. **S8, browser SDK:** captions, confirm card, screen context, two-way UI actions, React hooks. Gate: browser SDK and host confirmation scenarios pass.
10. **S9, hands-free:** turn detection, barge-in, fillers, prefetch, latency breakdown in traces. The gate requires synthetic browser speech to complete a hands-free turn, interrupt an active reply and preserve confirmation, with stage timings recorded.
11. **S10, sample app and hosted demo:** free hosted config, deploy.
12. **S11, benchmark and README:** public benchmark, demo video, quickstart. Gate is a rerun with scored actions and per-stage timings, plus the video and quickstart linked here.

**Next gate:** measure audible hands-free latency over 20 physical microphone and speaker turns and reduce the delay toward the first-audio budget. The physical echo and interruption smoke check exposed a skipped board name, which was fixed and heard on retest. Pepper integration takes place in the Pepper repo.

Suggested model: GPT-6.2 Astra at High effort for core work, Extra High or Max for hard bugs such as interruption timing, GPT-6.2 Sol at Light or Medium for small edits (checked on OpenAI's Codex models page; confirm names in Codex's model picker).

## Left for Codex to decide

- Project and package names.
- The exact action API shape and how undo is declared per action.
- How the confirmation state machine is built and how yes or no is detected in speech.
- Resolver strategy (fuzzy matching, ranking) and the time-parsing library.
- Eval and benchmark file formats.
- Confirm card and captions UI design.
- How screen context is described to the model.

## Risks

- **Scope:** the biggest risk. Hold v1 to the list at the top.
- **LiveKit Node lags Python:** one Node release had an interruption bug that left about 3% of calls silent. The wrapper and version pinning contain it.
- **Local speed:** may miss the 800 ms goal; hosted mode is the fallback.
- **Free tier limits:** they can change; the demo must fail gracefully when limits are hit.

## Sources

- [LiveKit: pipeline vs realtime](https://livekit.com/blog/realtime-vs-cascade)
- [Deepgram: speech-to-speech vs cascade](https://deepgram.com/blog/speech-to-speech-vs-cascade-voice-agent-architecture)
- [LiveKit tool design](https://docs.livekit.io/agents/logic/tools/design/)
- [Vapi client-side tools](https://docs.vapi.ai/tools/client-side-websdk)
- [ElevenLabs agent testing](https://elevenlabs.io/docs/agents-platform/customization/agent-testing)
- [Gradium TTS latency benchmark](https://gradium.ai/content/tts-latency-benchmark-2026)
- [RDNA4 Vulkan vs ROCm benchmark](https://runaihome.com/blog/rdna4-vulkan-vs-rocm-local-llm-benchmark-2026/)
- [ROCm on Windows compatibility](https://rocm.docs.amd.com/projects/radeon-ryzen/en/latest/docs/compatibility/compatibilityrad/windows/windows_compatibility.html)
- [LiveKit pricing](https://livekit.com/pricing)
- [Cartesia pricing](https://www.cartesia.ai/pricing)
- [OpenAI Codex models](https://learn.chatgpt.com/docs/models)

Most figures come from vendor pages and were not measured by us.
