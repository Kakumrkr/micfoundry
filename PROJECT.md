# Voice Toolkit

## What is our goal?

Voice Toolkit lets a signed-in staff member speak to a web app and have it carry out work with that person's access. Anyone can run it free on local models or with their own provider keys. It costs the owner nothing to build, test or demo. Version 2 adds a salon desk sample with a practice database of made-up salons, staff, clients and appointments in memory for each page session.

Imagine saying “Move Priya’s 3 PM appointment to 4.” The app searches records visible to that staff member and interprets times in their workplace’s time zone. It asks a follow-up question if two records match. It remembers the conversation until the page closes or reloads, so “actually, make it 4:30” can revise a pending change. When the details are clear, the salon calendar shows a preview while the agent reads the details back. The user says yes or taps Confirm, and the host applies the change once. “Undo that” asks for fresh approval while undo is open.

| Part | What it does |
| --- | --- |
| Browser SDK | Opens the microphone, plays the reply, displays captions and confirmation cards, and sends the active view. An optional panel inspects a practice turn and exports it for replay. Use the SDK from JavaScript or React. |
| LiveKit and WebRTC | Connect the browser and voice worker. Audio travels as a media stream. Small messages carry typed requests, captions, screen context and UI calls. |
| Voice worker | Whisper recognizes speech. Qwen, served by llama.cpp, reads the request and proposes tools. KittenTTS turns model clauses into audio as they arrive. Whisper and Qwen use the Radeon GPU through Vulkan, and KittenTTS uses the CPU. |
| Host action server | Runs inside the app's backend. The host defines permitted actions with JSON Schema, which Ajv checks. The server binds actions to the authenticated user and workplace. SQLite records each exact proposal, execution claim, outcome and undo window. |
| Hosted sample | Render runs the page, voice worker and confirmation server together. LiveKit Cloud carries the audio, Deepgram recognizes and speaks English, and Groq runs the model that proposes actions. |

**What makes a change safe?** The model can propose a change. Only the authenticated host can execute it, after an explicit decision bound to the exact proposal. Edits need a new decision. Retries reuse the same request and proposal. Screen fields, tool results and record names are treated as data. Audio and captions stay in memory by default. A retaining adapter requires host opt-in, and adapters must declare a never-train policy.

**What counts as finished?** The local salon shows a proposed change on the calendar, takes a spoken yes, reads back changes and can undo them. A developer can inspect a turn, save it as a test and run a safety check on the app's actions. The remaining version 2 work is open-source packaging, a hosted salon with both microphone modes, a GitHub Pages replay and a launch video. The speed goal is first audio within 0.8 seconds at the median and 1.5 seconds at the 95th percentile.

## What have we built so far?

**Try the salon desk.** Install the workspace with Node 24 and the pinned pnpm, then run `pnpm demo:scripted`. Open the printed link, select **Try saying**, and choose Priya Sharma when the assistant asks which Priya. A dashed appointment appears at 4 PM. Confirm to move the solid booking and tap **Undo** during the countdown to restore it. **Under the hood** shows when the host resolves records, prepares a specific proposal and executes it. Reset restores the practice data and clears the conversation. [Scripted setup](README.md#run-the-scripted-salon-desk)

On the RX 9070 XT PC, run `pnpm demo` and connect your microphone. Hold **Hold to talk** or Space to speak. Say yes after the read-back finishes, or use the confirmation buttons. [Live setup](README.md#run-the-sample-app-on-windows)

```mermaid
flowchart LR
    B[Sample page and browser SDK] -->|Open the practice page| J[Sample HTTP server]
    J -->|Private room and session credentials| B
    J -->|Private diary and journal per salon session| H[Host action server]
    B -->|Audio or typed requests plus screen context| W[Voice worker]
    W <-->|Recognized text and streamed reply audio| S[Local Whisper and KittenTTS or hosted Deepgram]
    W <-->|Turns, latest choices and pending proposal| C[Room memory]
    W <-->|Request, recent context, tool calls and text as it arrives| M[Local Qwen or hosted Groq]
    W <-->|Registered UI action and result| B
    W -->|Tool name, revised details or history request| H
    H -->|Resolved proposal and read-back, or a question| W
    W -->|Captions, card, audio chunks and spoken decision| B
    B -->|Voice or tap decision for the exact displayed card| H
    H -->|Authenticated execution and recorded outcome| A[Host app data]
    H -->|Recorded status| B
    W -->|Turn timings and opted-in conversation| T[Under the hood]
    H -->|Proposal states and opted-in tool results| T
    T -->|Save as test| R[Replay file for browser and CI]
```

**How to integrate an app.** The quickstart walks through one read-only action using the sample as a template. Authenticate the host query and bind the worker’s private room and allowed tools to that staff session. In the browser, add the microphone controls, audio and captions. For a write, mount the host’s trusted user route and connect the review card to it. React apps can use `useVoice`, `useCaptions` and `useConfirmation` with the same client. [Integration quickstart](README.md#add-voice-to-your-app-in-about-10-minutes)

**How a request becomes exact.** The host gives the model each permitted tool's description and input fields. The salon host checks those fields, finds visible records, and interprets times in the salon's own time zone. If the host needs more detail, it returns a question to the model without creating a proposal. Otherwise it saves the record IDs, time and version together with a read-back and a before-and-after preview. The worker speaks that saved sentence and the trusted host route applies the saved details after a yes. [Action server setup](packages/action-server/README.md#mount-in-the-host-backend)

**How retries and undo work.** The host derives a journal from the authenticated workplace and user. It saves an execution claim before it calls app code. If the worker dies mid-change, a retry can report an uncertain outcome without running the handler again. The journal lists up to ten completed changes with their original read-backs and undo state. The same trusted host route handles confirmation and undo and records whether the user spoke or tapped. [Execution and undo](packages/action-server/src/execution.ts)

**How we verify it.** `pnpm check` lints and builds the toolkit, checks documentation and licenses, and runs the test suite. The manifest check catches identity fields in model arguments and missing write handlers. Its route checks rejected extra identity fields, worker decisions and stale approval, and proved duplicate clicks applied one change. The salon produced zero findings. [Manifest and replay commands](README.md#check-actions-and-replay-scenarios) · [GitHub Actions](https://github.com/Kakumrkr/voice-toolkit/actions)

**Hosted sample.** An invitation opens a fresh board with separate credentials for media and confirmation. The worker streams speech to Deepgram after the user starts talking, clips off the quiet tail and sends Aura audio to the browser as it arrives. In hands-free mode it mutes after one minute without speech. Local Chrome with offline provider fixtures verified the gate and mute through the real media path. [Hosted setup](README.md#deploy-the-hosted-demo) · [Demo video (MP4)](https://github.com/Kakumrkr/voice-toolkit/releases/download/session-11-demo/voice-toolkit-demo.mp4)

**Run the hosted sample on your PC.** With the provider settings in an ignored `.env`, build the Docker image and publish port 7870 to Windows loopback. Open the full invite at `127.0.0.1:7870`. Connect the microphone and choose push-to-talk or hands-free. The Docker preview uses the cloud speech and model providers. [Docker preview commands](README.md#deploy-the-hosted-demo)

**What the salon benchmark showed.** `pnpm bench:voice` feeds synthetic speech to the browser microphone track. The RX 9070 XT run checked a diary read, which Priya, a confirmed move and a declined cancellation. All 20 trials matched and decoded audio. From clip end to first decoded audio, the median was 1,551 ms and p95 was 2,198 ms. Both exceed the project's speed targets. [Salon browser trials](bench/results/voice-salon-rx-9070-xt.json)

**Earlier board measurements.** The owner accepted a hands-free recording with seven command-and-reply pairs including warm-up. The timing file records individual turns and the reply that began after a filler. The board remains the hosted example until the S20 salon migration. [Board browser trials](bench/results/voice-s17-compact-rx-9070-xt.json) · [Acoustic timings](bench/results/voice-s17-acoustic-rx-9070-xt.json)

**Save a practice session.** Run `pnpm demo:scripted --devtools` and open **Under the hood** to see what the assistant heard, which tools it asked for, what the host returned and where it spent time. **Save as test** downloads a JSON file that plays the same turn packets in the browser and checks the same calls and final diary in CI. The recording is opt-in and lives in the page session until you save it. [Recorded example](packages/salon-desk/test/scenarios/saved-priya-move.json)

**Try the salon’s spoken decisions.** The recorded tests drive the real salon store, journal and browser SDK without provider keys. Say “yes” after the read-back and the change runs once. Change the time or staff member and the revised details need fresh approval. “Maybe” repeats the read-back once, and speech that interrupts the read-back leaves the booking alone. Ask what changed or say “undo that” and confirm to restore Priya Sharma’s booking to 3 PM. [Salon decision tests](packages/salon-desk/test/decisions.test.mjs)

**What the salon checks cover.** Scripted Chrome checks the export, keyboard controls, contrast and reduced motion across both sizes and themes. The scenario suite uses the real practice diary and confirmation journal with recorded model replies. On the owner's PC, live Qwen passed 32 of 33 scenarios, including the two-Priya follow-up and confirmed undo. It missed the expected result for Jordan's Wednesday diary. Synthetic live audio also verified spoken confirmation, tap confirmation and decline. [Scripted checks](scripts/shot/flow.mjs) · [Scenario checks](packages/salon-desk/test/scenarios.test.mjs) · [Live checks](scripts/shot/live.mjs)

**Next milestone.** In S19, the owner chooses a project name, npm scope and license. Packaging then makes the toolkit installable and verifies a fresh app can run a scripted turn with it. [Roadmap](docs/ROADMAP.md#s19-open-source-packaging)

### Repository file guide

| Folder | Files and what they do |
| --- | --- |
| Root | `README.md` holds the design, setup, rules and session gates. `PROJECT.md` is this guide. `AGENTS.md` gives Codex its rules, and `.agents/skills/` holds its session-close and UI review procedures. |
| Root | `package.json` pins the tools and defines commands. `pnpm-workspace.yaml` locates packages. `pnpm-lock.yaml` fixes resolved dependencies. `.node-version` selects Node 24 for CI. |
| Root | `tsconfig.json` builds the workspace projects. `tsconfig.base.json` sets strict TypeScript defaults. `biome.json` configures linting. `Dockerfile` and `render.yaml` package the hosted service. `.env.example` lists provider settings. |
| `.github/workflows/` | `ci.yml` runs checks on Linux and Windows and smoke-tests the hosted image on Linux. |
| `docs/` | `DECISIONS.md` records why dependencies and architectural choices were introduced. `ROADMAP.md` holds each session's contract, gate tests and owner checkpoints. |
| `scripts/` | `check-docs.ts` enforces allowed Markdown paths and sizes. `check-licenses.ts` enforces the license allowlist. `policy.test.ts` tests both policies. `tsconfig.json` typechecks the scripts. |
| `scripts/bench/` | `local.ts` compares speech recognizers. `salon-voice.mjs` scores the salon flows and reports timings. `chrome.mjs` injects clips into Chrome and detects decoded reply audio. The report tests check the published evidence. |
| `bench/` | `windows.ps1` prepares assets and launches model, text or voice modes. `windows-assets.json` pins downloads and checksums. `results/` contains the speech-model and browser trial measurements. |
| `packages/action-server/` | `README.md` shows host integration. `package.json` declares exports and Ajv. `tsconfig.json` builds the package. |
| `packages/action-server/src/` | `index.ts` declares actions, validates schemas and exports MCP tool descriptions. `server.ts` authenticates requests and binds them to the current user's permissions and workplace journal. |
| `packages/action-server/src/` | `execution.ts` manages proposals, confirmation, execution, status and undo. `journal.ts` stores claims and audit events in SQLite. `errors.ts` names failures the host can handle. |
| `packages/action-server/src/` | `names.ts` matches visible records and checks follow-up choices. `date-time.ts` resolves calendar phrases and clock changes in the tenant’s time zone. |
| `packages/action-server/test/` | `actions.test.mjs` checks schemas and MCP metadata. `execution.test.mjs` checks confirmation, retries, worker loss and undo. `resolvers.test.mjs` checks names and time zones. `server.test.mjs` checks authentication and tenant isolation. |
| `packages/agent-core/` | `README.md` shows text and voice integration. `package.json` declares exports and worker dependencies. `tsconfig.json` builds the package against the host and browser contracts. |
| `packages/agent-core/src/` | `index.ts` runs the tool loop. `action-client.ts` sends host requests. `conversation.ts` holds room history and manages the prompt budget. `local-model.ts` and `model-stream.ts` check model replies and read token usage. |
| `packages/agent-core/src/` | `voice-room.ts` handles LiveKit turns and disconnects. `voice-playback.ts` queues and interrupts audio. `voice-recording.ts` builds turn traces. `voice-turn.ts` connects speech and typing to the tool loop. `spoken-confirmation.ts` classifies responses and waits for the read-back to finish. |
| `packages/agent-core/demo/` | `hosted.mjs` and `hosted-http.mjs` start isolated hosted board rooms. `http.mjs` serves the page and signs room tokens. `host.mjs` declares board actions. `local-speech.mjs` and `cloud-speech.mjs` connect the speech providers. |
| `packages/agent-core/test/` | `text.test.mjs` replays model and tool turns against a real host journal. `hands-free.test.mjs` checks prefetch permissions, exact arguments, retries and streamed tool calls. |
| `packages/browser-sdk/` | `README.md` shows JavaScript and React integration. `package.json` declares public entry points and dependencies. `tsconfig.json` builds the SDK with browser types. |
| `packages/browser-sdk/src/` | `index.ts` exports the browser API. `client.ts` and `client-types.ts` cover microphone modes, typed turns, captions and decisions. `connection.ts` handles requests and UI responses. `protocol.ts` checks and encodes room messages. |
| `packages/browser-sdk/src/` | `livekit.ts` connects the microphone and room messages. `confirmation-card.ts` binds buttons to the displayed revision. `devtools.ts` mounts the opt-in panel and `replay.ts` plays captured turns. `react.ts` exposes SDK hooks. |
| `packages/browser-sdk/demo/` | `index.html` lays out the local demo. `client.js` wires the board, keyboard, microphone and card. `livekit-global.js` lets the unbundled demo import the local LiveKit script. |
| `packages/browser-sdk/test/` | `client.test.mjs` checks screen snapshots, captions, UI results, confirmation retries and invalid messages. |
| `packages/salon-desk/` | `demo/live.mjs` starts the Windows sample. `demo/` also serves scripted practice and captures opted-in turns. `src/host.ts` binds actions to the signed-in staff member. `src/store.ts` applies diary changes. `test/scenarios/` contains sample runs and a saved session. |
