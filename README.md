# Voice toolkit

Nov 30, 2026 · @Rama Krishna Rao Kakumani

Build an open, TypeScript-first toolkit that lets a web app's signed-in users talk to it, and lets it safely do real work in that app as that user. The voice pipe is mostly solved in open source; the gap is the action layer around it. This brief fixes the decisions and the boundaries. Implementation details are left for Codex to work out, session by session.

**v1 is done:** the safe action layer, voice, the browser SDK, a board sample, a hosted demo and a benchmark. **Keep v2 small:** a salon desk sample with practice data, memory for the page session, spoken confirmation, streaming replies, the four signature features below and an open-source release. Scope is the main risk on this project.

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

- Let signed-in staff run a real app by voice. “Move Priya’s 3 PM to 4” finds the record, asks when two match, shows and reads back the exact change, waits for a spoken yes and moves it on screen. “Actually, make it 4:30” works because the page session remembers.
- Ship as an open-source, TypeScript-first toolkit anyone can run: free local models on their own GPU, or their own provider keys at the speed their plans allow.
- Cost the owner $0 to build, test and demo. The hosted demo uses free plans and the Deepgram signup credit.
- Deliver a polished salon desk sample that starts with one command on Windows and Linux, a live demo, a replay demo on GitHub Pages that never runs out of quota, a video, a rerunnable benchmark, a ten-minute quickstart, publishable packages and a professional open-source repository.

**Not in v2:** customers or anonymous users, phone calls, mobile apps, speech-to-speech models, multi-language, memory beyond one page session. The design leaves room for each.

## Decisions

| Area | Decision | Why |
| --- | --- | --- |
| Pipeline | Cascaded: streaming STT, then LLM with tools, then streaming TTS | Most reliable tool calls; text at every step for logs, redaction and evals |
| Speech-to-speech | Later, as a swappable adapter | Faster and more natural, but weaker at actions and harder to debug |
| Audio base | LiveKit Agents for Node, wrapped behind our own interface | TypeScript, Apache-2.0, turn detection and interruptions built in; wrapper lets us replace it |
| Language | TypeScript everywhere, pnpm monorepo | Fits web app teams; most rivals are Python-first |
| Surfaces | Web first: plain JS SDK plus React hooks | Easiest to build and to show with a link |
| Users | Signed-in staff only | Known identity and permissions; a limited public role is designed in for later |
| Models | Local by default on the RX 9070 XT; free hosted tiers for the public demo; adopters bring their own keys | $0 for the owner; all behind the same adapters |
| Data | Never train on app data, by default | Protects host data; adapters must declare their data policy |
| Memory | One page session, held in the worker's memory | Follow-ups work; closing or reloading the page starts fresh and nothing is stored |

## What sets it apart

Ranked. Items 1 to 6 are built. Items 7 to 10 are the v2 signature features; 11 and 12 follow.

1. **Safe actions:** each action is read, write or destructive. The runtime, not the model, enforces read-back confirmation, keeps listening while it waits, blocks double execution, tracks status (pending, running, done, failed, unknown) and offers undo.
2. **Act as the user:** the user's identity, permissions and tenant flow into every action, typed. The tenant never comes from model output.
3. **Name matching:** "Priya", "the second one", "next Tuesday" resolve to real records in the tenant's time zone; two matches means the agent asks.
4. **Two-way screen actions:** browser actions return results to the agent; privileged writes stay on the server. Screen context feeds each turn.
5. **In-app evals:** replay text or audio, then check the action called, its arguments, app data and UI events, in CI.
6. **Fast tool turns:** prefetch likely reads, short spoken fillers, and a latency breakdown that includes tool time. v2 speaks replies as they stream.
7. **Ghost preview:** while the agent reads a change back, the real screen shows it in its new place, marked pending. The host supplies the before and after records; the browser only renders them.
8. **Spoken history and undo:** “What did you just change?” and “Undo that” read and reverse the signed-in user's own journal entries, under the same confirmation rules.
9. **Voice devtools:** a browser panel shows each turn's transcript, tool calls, host data and latency waterfall. **Save as test** turns any session into a replayable scenario that CI runs.
10. **Action safety check:** one command lints a host's action manifest (identity fields in model input, writes without undo, unbounded text) and runs the adversarial scenario pack against it.
11. **Privacy:** never-train adapters, optional on-device wake word.
12. **Import:** turn existing MCP tools or OpenAPI routes into actions.

## How it fits together

```
Browser SDK      mic, captions, confirm card, ghost preview, screen context, UI actions
    |  WebRTC (LiveKit)
Voice server     LiveKit voice loop + agent core. Shared, holds no app data
    |  signed calls with the user's short-lived token
Action server    package mounted in each app's backend: actions, resolvers,
                 confirm policy, idempotency, undo, audit log
    |
Host app         the salon desk sample, or any app's API
```

Example, "move Priya's 3 PM to 4": the browser streams voice and screen context; the agent proposes the move action; the action server resolves "Priya's 3 PM" and "4"; because it is a write, the agent reads it back while the ghost preview and confirm card show; on a spoken yes or a tap it runs once under an idempotency key; the agent says it's done, the screen updates, and undo stays open briefly.

## Rules that must hold

These are invariants. Codex decides how to implement them, not whether.

- A write or destructive action never runs without an explicit yes for those exact parameters. Any change to the parameters needs a new yes.
- The model can only propose. Execution happens in the action server.
- Actions run with the end user's own permissions. Tenant comes from auth, never from model output.
- No memory, cache or embedding is shared across tenants. Conversation memory belongs to one user's page session, stays in worker memory and is cleared when the page closes or reloads or the session ends.
- A spoken yes counts only as the answer to the read-back of the current proposal revision; anything unclear is asked again. Read-backs and previews come from the host's resolved records, never from model text.
- Tool results and user-entered text (notes, names) are data, never instructions.
- A retry or reconnect never executes an action twice.
- Audio is not stored by default. Transcripts are stored only if the host opts in.
- Adapters declare whether the provider trains on data or retains it; never-train is the default and blocks adapters that can't promise it.
- Only permissive licenses (MIT, Apache-2.0, BSD) in dependencies.

## Stack and cost

The table records the design assumptions about providers and cost. Local timing measurements are in the [Session 1 benchmark](bench/results/rx-9070-xt.json). The owner's budget is $0: build and test on local models, and run the demo on free plans and the Deepgram signup credit. Adopters supply their own provider keys.

| Slot | Local default (RX 9070 XT, Windows) | Public demo (free hosted) |
| --- | --- | --- |
| VAD and turn taking | Silero voice activity detection and a short silence threshold, on CPU | Same |
| Speech to text | whisper.cpp base.en on Vulkan for short English commands. Nemotron 0.6B on CPU remains the streaming comparison. | Deepgram streaming Nova-3 on the signup credit, sent only detected speech |
| LLM | llama.cpp server on Vulkan, Qwen3.5-9B (about 62 tokens/s on this card in one benchmark) | Groq free tier with GPT-OSS 20B and Zero Data Retention |
| Voice | KittenTTS on CPU for live replies. Kokoro supplies the benchmark input clips. | Deepgram Aura-2 on signup credit |
| Media and agent | LiveKit Server and Node voice worker on the home PC | LiveKit Cloud Build for media, with the worker in the Render service |
| Frontend and sample host | Local Node server | Render Free Docker web service, including the trusted confirmation route |
| CI | GitHub Actions, free for a public repo, no GPU | Evals use tiny CPU models or Groq free |

AMD notes: Vulkan needs no ROCm and works on Windows. ROCm on Windows is partial; use WSL2 or Linux only if PyTorch or vLLM is needed. faster-whisper is CPU-only on AMD. Never attach the home PC as a CI runner to a public repo.

### Run the sample app on Windows

After the [frozen workspace install](#working-from-this-brief), use PowerShell 7 on the RX 9070 XT PC. From the repository root:

```powershell
pnpm demo
```

The command builds the packages and fetches the pinned local speech, model and media assets the first time. Open the printed Chrome or Edge link and select **Connect microphone**. Hold **Hold to talk** or Space and ask “Move Priya’s 3 PM to 4.” Choose Priya Sharma, check the dashed preview and say yes after the read-back, or tap **Confirm**. While the undo notice is open, tap **Undo** or say “undo that.” Each turn accepts up to 30 seconds of speech. Ctrl+C stops the demo.

Use **Board sample** below the diary to open the original Windows demo. On the board, **Hands-free listening** listens between turns and accepts interruptions during a reply. The board supports “What is the name of this board?”, “Show tomorrow” and a confirmed rename. The launcher uses ports 7870–7871 and 7880–7882.

### Run the scripted salon desk

Run `pnpm demo:scripted` and open the printed link. Choose a **Try saying** prompt to see the practice calendar, hear recorded replies and try confirmation or undo. **Under the hood** shows events from the signed-in host and measured stages from the worker. **Reset** starts with fresh bookings and conversation state. Scripted mode needs no microphone, provider keys or model downloads.

Build with `pnpm build` and run `pnpm shot` to capture both themes and viewport sizes under `.notes/shots/s16/`. Use `pnpm shot --check` to exercise the suggested flows and verify console errors, accessible names, contrast, keyboard operation and reduced motion. On the RX 9070 XT PC, run `node scripts/shot/live.mjs` after building to verify spoken confirmation, tap confirmation and decline with synthetic audio.

### Deploy the hosted demo

The [hosted sample page](https://voice-toolkit-demo.onrender.com) is public. Open a private invitation link to connect the microphone.

1. Use [LiveKit Cloud Build](https://livekit.com/pricing) for media, [Deepgram signup credit](https://developers.deepgram.com/guides/fundamentals/make-your-first-api-request) for speech, and [Groq Free](https://console.groq.com/docs/rate-limits) for tool calls. Enable [Groq Zero Data Retention](https://console.groq.com/docs/your-data) in Data Controls before using its key. Deepgram requests opt out of model improvement and content retention.
2. Create a [Render Blueprint](https://render.com/docs/infrastructure-as-code) from the repository's `main` branch. The [Blueprint](render.yaml) requests one Free Docker web service. Set the required service environment variables using [.env.example](.env.example) as a reference. `DEMO_INVITE` is a random URL-safe string of at least 32 characters. The service takes its public origin from Render.
3. Visit `/health` on the Render URL to check that the service is running. Open the root URL with `#` followed by the invite value. Select **Connect microphone** and try a board read, view switch, and confirmed rename using sample data. Share the invitation link privately. For a loopback preview with the same hosted providers, fill an ignored `.env`, build, and run `pnpm demo:hosted`.

The hosted board supports push-to-talk and hands-free listening. For hands-free, the worker retains a short lead-in and opens Deepgram recognition when the microphone level crosses the speech threshold. It drops idle audio and the quiet tail at the end of a turn, and mutes the microphone after one minute of inactivity. Each of the two concurrent sessions lasts up to five minutes, allows 12 voice turns and starts with a fresh board, private media room and temporary action journal. A turn counts when recognition starts, including an interrupted turn. Render may take about a minute to wake. An exhausted speech credit or provider usage limit can make replies unavailable. [Render Free limits](https://render.com/docs/free)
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

The RX 9070 XT matched all 20 actions and decoded audio on every turn at **817 ms p50 and 915 ms p95**, passing the browser targets of 1.0 s and 1.5 s. The local board asks the pinned Qwen 9B model for one short action when the command stands on its own, and the board speaks a successful read or view change from the tool result. Follow-ups and compound requests can use the full tool loop. The report includes the model file's SHA-256. [Current trials](bench/results/voice-s17-compact-rx-9070-xt.json) · [Earlier KittenTTS trials](bench/results/voice-s17-kitten-rx-9070-xt.json) · [Kokoro trials](bench/results/voice-s17-rx-9070-xt.json)

Current stage timings in milliseconds (p50 / p95) were 150 / 151 for endpoint wait, 34 / 40 for Whisper, 79 / 85 for the first model token, 169 / 188 for total model work, 3 / 10 for host and UI tools, and 166 / 176 for the first synthesis chunk. The worker queued first audio at 501 / 555 after its speech-end mark. The browser decoded it at 640 / 709 after button release. Stages can overlap.
Run `node scripts/bench/kokoro.mjs` after the demo assets are installed to time Kokoro by thread count and phrase length. The live demo streams model clauses starting at punctuation after three words. It speaks the host's complete confirmation read-back with a shorter lead-in. [Kokoro tuning](bench/results/kokoro-s17-rx-9070-xt.json) · [Synthesis comparison](bench/results/reply-tts-s17-rx-9070-xt.json)

### Reproduce the local benchmark

On Windows x64 with Node 24, npm, PowerShell and the RX 9070 XT available as Vulkan0, run from the repository root:

```powershell
.\bench\windows.ps1 -Prepare
```

The first run downloads about 6.5 GB of model and runtime assets, verifies their SHA-256 hashes and installs the pinned speech bindings in `.notes/bench/`. For subsequent runs use `.\bench\windows.ps1`. The script starts a temporary localhost llama.cpp server and writes raw trials and percentile summaries to `.notes/bench/results.json`. The [reference run](bench/results/rx-9070-xt.json) is a separate, reviewed copy.

Each recognizer gets one uncounted warm-up turn, then five rounds of the same four synthetic staff requests. The runner alternates engine order, streams 160 ms chunks to Nemotron at playback speed and gives Whisper the complete clip at its known end. It times the final transcript from that boundary, Qwen's first visible text and complete reply over loopback, and Kokoro's first returned audio chunk. The combined time includes waiting for Qwen’s complete reply before starting synthesis. Real microphone endpoint detection, app actions, WebRTC and speaker playback are future measurements. The p95 is the 19th fastest of 20 trials per recognizer.

### Check hands-free audio with a physical microphone and speakers

Run the local sample with the microphone and speakers selected in Windows. Turn on hands-free listening and keep the tab visible. At normal speaker volume, ask for the board name, listen to the full reply, then stay quiet for five seconds. The reply should cause no extra listening turn or response. Ask to rename the board to Reception. During the spoken read-back, say “Show tomorrow.” The old reply should stop, Tomorrow should open and the board name should stay unchanged. If the reply is too short, try the label North Reception and Appointment Scheduling. Check the launcher's traces for a completed read and an interrupted rename with `reply-first-audio` followed by `interrupted`.

For latency, use a phone or another recorder beside the test position to capture both your voice and the speaker output for the sample commands. After one warm-up, run five rounds of the four [browser benchmark](#benchmark-the-sample-board-in-a-browser) scenarios in hands-free mode. Measure the last audible part of each command to the first audible output from the assistant on that same recording. Mark fillers and time the substantive reply separately. Report failed turns, the audio devices and volume, and the 10th and 19th ordered times when all 20 turns have audio. Keep the recording local and retain only timing and outcome data. For S17, the owner accepted one acoustic recording and the results report per-turn estimates. [Acoustic timings](bench/results/voice-s17-acoustic-rx-9070-xt.json)

## Speed targets

Goal is under 800 ms from end of user speech to first audio at p50 and under 1.5 s at p95. CI checks the published benchmark statistics against the raw trials and exercises deterministic action scenarios. The GPU browser benchmark runs locally and passed the S17 gate of 1.0 s p50 and 1.5 s p95. The 800 ms median remains a project goal.

## Sample app: salon desk

- Practice data: a seeded SQLite database for each page session, with two salons in different time zones, staff, clients, services, opening hours and a week of appointments on a fixed demo clock. It includes two clients named Priya, back-to-back bookings, a staff day off and a client note that contains an injected instruction.
- The salon host exposes six actions to Node callers. Staff can list appointments, find openings and look up clients. Front desk staff can also book, move and cancel appointments after confirming the host's read-back. Version checks protect changes and undo. [Salon host setup](packages/salon-desk/README.md)
- The worker keeps recent exchanges, offered choices and the pending proposal for one room. Run `pnpm eval:local` on the Windows RX 9070 XT PC to replay typed and spoken salon follow-ups with Qwen. The command uses the pinned local model and fetches it on first use. `pnpm check` runs the recorded replay without a model. [Salon conversation tests](packages/salon-desk/test/conversation.test.mjs)
- Hosts can enable spoken confirmation for the exact card on screen after its read-back finishes. A correction asks for fresh approval. The same trusted route handles taps and spoken decisions, including undo. The journal supplies the spoken history. [Salon decision tests](packages/salon-desk/test/decisions.test.mjs)
- The salon page shows staff diaries, the host’s proposed move, confirmation and a timed undo notice. Switch practice staff or salons to try access rules. [Run scripted mode](#run-the-scripted-salon-desk)
- The sample shows how a host wires the toolkit. It is not a booking product. [Fixture records](packages/salon-desk/README.md#the-fixture)

## Repo boundaries

The repo holds code, tests and a few short docs. Everything else stays out.

- **Allowed Markdown:** README.md (max 250 lines), AGENTS.md for Codex rules (max 120 lines), PROJECT.md for the owner’s illustrated project guide (max 100 lines), docs/DECISIONS.md, docs/ROADMAP.md (max 300 lines), one `.agents/skills/<name>/SKILL.md` per Codex skill (max 80 lines), and one README per package (max 60 lines). Nothing else until S21 adds the community files.
- **DECISIONS.md:** one entry per real decision, max 6 lines each: date, decision, why, what it replaces. No essays.
- **Never committed:** session logs, plans other than the roadmap, transcripts, status files, next-session prompts, generated API docs. Keep them outside the repo or in a git-ignored notes folder.
- **Enforced in CI:** a script that fails on any Markdown file outside the allowlist or over its line cap, plus a license check on dependencies.
- **Code hygiene:** no source file over 400 lines, no new dependency without a DECISIONS entry, no commented-out code.
- **Each session ends with** the applicable checks passing and at most one DECISIONS entry. Push the completed work to `origin/main` and verify the remote contains the commit. If a check or push is blocked, report the blocker and what still needs to land.
- **Handoff in the closing message.** Give the commit, check results, next gate, and anything unfinished or worth carrying forward. When using a PR, include the handoff in its description too.

## Session plan for Codex

The [roadmap](docs/ROADMAP.md) holds every session's contract, gate tests and owner checkpoints, and its status line names the current gate. Codex can split or merge sessions, but each one ends at its gate. Repository skills in `.agents/skills/` give Codex its session-close and UI review procedures.

**Done, S0–S17.** Repo setup, local benchmark, action contract, safe execution, acting as the user, name matching, text agent, push-to-talk voice, browser SDK, hands-free, hosted demo, public benchmark, salon practice data, appointment actions, conversation memory, spoken confirmation with history and undo, scripted and live salon desk, and streaming replies.

**Ahead.** S18 voice devtools and safety check · S19 open-source packaging · S20 live demo, replay demo and video · S21 open-source launch.

**Next gate is S18, voice devtools and safety check.** Save a voice turn as a replayable test, check the salon action manifest and publish a salon benchmark. [S18 contract](docs/ROADMAP.md#s18-voice-devtools-and-safety-check)

Suggested model: GPT-6.2 Astra at High effort for core work, Extra High or Max for hard bugs such as interruption timing, GPT-6.2 Sol at Light or Medium for small edits (checked on OpenAI's Codex models page; confirm names in Codex's model picker).

## Left for Codex to decide

- Project and package names.
- Seed contents, the demo clock and how history is trimmed to its budget.
- How yes, no and edits are recognized in speech, and how a spoken yes reaches the host as the user's decision.
- The ghost preview format and the devtools layout.
- Scenario and saved-test file formats.
- What the manifest safety check flags and how it reports.
- How the hosted demo meters free quotas per session.

## Risks

- **Scope:** the biggest risk. Hold v2 to the list at the top.
- **LiveKit Node lags Python:** one Node release had an interruption bug that left about 3% of calls silent. The wrapper and version pinning contain it.
- **Local speed:** may miss the 800 ms goal; hosted mode is the fallback.
- **Free tier limits:** they can change; the demo must fail gracefully when limits are hit. Groq's free tier allows about 8,000 tokens a minute and 200,000 a day, so memory and tool definitions must fit a per-turn budget, and the video carries the demo when the quota is gone.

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
