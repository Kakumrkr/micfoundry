# Voice Toolkit

## What is our goal?

Voice Toolkit lets a signed-in staff member speak to a web app and have it carry out work with that person's access. Anyone can run it free on local models or with their own provider keys. It costs the owner nothing to build, test or demo. Version 2 adds a salon desk sample with a practice database of made-up salons, staff, clients and appointments in memory for each page session.

Imagine saying “Move Priya’s 3 PM appointment to 4.” The app searches records visible to that staff member and interprets times in their workplace’s time zone. It asks a follow-up question if two records match. It remembers the conversation until the page closes or reloads, so “actually, make it 4:30” can revise a pending change. When the details are clear, the salon calendar shows a preview while the agent reads the details back. The user says yes or taps Confirm, and the host applies the change once. “Undo that” asks for fresh approval while undo is open.

| Part | What it does |
| --- | --- |
| Browser SDK | Opens the microphone, plays the reply, shows captions and confirmation cards, and sends app-selected context such as the active view. Use it from JavaScript or React. |
| LiveKit and WebRTC | Connect the browser and voice worker. Audio travels as a media stream. Small messages carry typed requests, captions, screen context and UI calls. |
| Voice worker | Silero detects speech and pauses in hands-free mode. Whisper turns finished phrases into text. Qwen, served by llama.cpp, reads the request and proposes tools. Kokoro turns the reply into audio. Whisper and Qwen use the Radeon GPU through Vulkan. Silero and Kokoro use the CPU. |
| Host action server | Runs inside the app's backend. The host defines permitted actions with JSON Schema, which Ajv checks. The server binds actions to the authenticated user and workplace. SQLite records each exact proposal, execution claim, outcome and undo window. |
| Hosted sample | Render runs the page, voice worker and confirmation server together. LiveKit Cloud carries the audio, Deepgram recognizes and speaks English, and Groq runs the model that proposes actions. |

**What makes a change safe?** The model can propose a change. Only the authenticated host can execute it, after an explicit decision bound to the exact proposal. Edits need a new decision. Retries reuse the same request and proposal. Screen fields, tool results and record names are treated as data. Audio and captions stay in memory by default. A retaining adapter requires host opt-in, and adapters must declare a never-train policy.

**What counts as finished?** The first release is done: a one-command board sample, a hosted demo and short video, a roughly ten-minute integration guide, and a rerunnable benchmark. Version 2 is finished when the salon desk runs with one command and remembers the page session. It must also take a spoken yes, start speaking replies within about a second, and include the four signature features. Those are the ghost preview, spoken history and undo, voice devtools whose **Save as test** button turns a conversation into an automated test, and a safety check for an app's action list. The hosted demo offers both microphone modes. A replay demo on GitHub Pages plays recorded sessions in the real page, so it never runs out of free quota. The packages are ready to publish under an open-source license, and the repository has the community files, automation and release process of a mature open-source project. The speed goal stays at first audio within 0.8 seconds at the median and 1.5 seconds at the 95th percentile.

## What have we built so far?

**Try the salon desk.** Install the workspace with Node 24 and the pinned pnpm, then run `pnpm demo:scripted`. Open the printed link, select **Try saying**, and choose Priya Sharma when the assistant asks which Priya. A dashed appointment appears at 4 PM. Confirm to move the solid booking and tap **Undo** during the countdown to restore it. **Under the hood** shows when the host resolves records, prepares a specific proposal and executes it. Reset restores the practice data and clears the conversation. [Scripted setup](README.md#run-the-scripted-salon-desk)

On the RX 9070 XT PC, run `pnpm demo` and connect your microphone. Hold **Hold to talk** or Space to speak. Say yes after the read-back finishes, or use the confirmation buttons. The original board is under **Board sample** and still supports hands-free listening. [Live setup](README.md#run-the-sample-app-on-windows)

```mermaid
flowchart LR
    B[Sample page and browser SDK] -->|Invite link starts a session| J[Sample HTTP server]
    J -->|Private room and session credentials| B
    J -->|Private diary and journal per salon session| H[Host action server]
    B -->|Audio or typed requests plus screen context| W[Voice worker]
    W -->|Local Whisper and Kokoro or hosted Deepgram| S[Speech recognition and synthesis]
    W <-->|Turns, latest choices and pending proposal| C[Room memory]
    W -->|Current request and relevant earlier turns| M[Local Qwen or hosted Groq]
    W <-->|Registered UI action and result| B
    W -->|Tool name, revised details or history request| H
    H -->|Resolved proposal and read-back, or a question| W
    W -->|Captions, card, reply audio and spoken decision| B
    B -->|Voice or tap decision for the exact displayed card| H
    H -->|Authenticated execution and recorded outcome| A[Host app data]
    H -->|Recorded status| B
    W -->|Measured turn stages| T[Under the hood]
    H -->|Proposal and journal events| T
```

**How to integrate an app.** The quickstart walks through one read-only action using the sample as a template. Authenticate the host query and bind the worker’s private room and allowed tools to that staff session. In the browser, add the microphone controls, audio and captions. For a write, mount the host’s trusted user route and connect the review card to it. React apps can use `useVoice`, `useCaptions` and `useConfirmation` with the same client. [Integration quickstart](README.md#add-voice-to-your-app-in-about-10-minutes)

**How a request becomes exact.** The host gives the model each permitted tool's description and input fields. The salon host checks those fields, finds visible records, and interprets times in the salon's own time zone. If the host needs more detail, it returns a question to the model without creating a proposal. Otherwise it saves the record IDs, time and version together with a read-back and a before-and-after preview. The worker speaks that saved sentence and the trusted host route applies the saved details after a yes. [Action server setup](packages/action-server/README.md#mount-in-the-host-backend)

**How retries and undo work.** The host derives a journal from the authenticated workplace and user. It saves an execution claim before it calls app code. If the worker dies mid-change, a retry can report an uncertain outcome without running the handler again. The journal lists up to ten completed changes with their original read-backs and undo state. The same trusted host route handles confirmation and undo and records whether the user spoke or tapped. [Execution and undo](packages/action-server/src/execution.ts)

**How we verify it.** At the root, `pnpm check` checks the docs and dependency licenses, lints and builds the TypeScript packages, and runs the tests. The tests cover stale cards, lost responses, repeat clicks, UI round trips, tenant isolation, ambiguous names and dates, undo, and recovery when a worker exits after changing data. [GitHub Actions](https://github.com/Kakumrkr/voice-toolkit/actions)

**Hosted sample.** The sample is live on Render Free. A private invitation opens a five-minute push-to-talk session with a fresh board. The browser gets separate credentials for media and confirmation. In five synthetic Chrome turns, the board read and view switch worked, a confirmed rename applied, a decline preserved the board, and reconnecting opened a fresh board. Chrome decoded first reply audio 1.57–2.71 seconds after button release. The short video shows the same actions in the Windows sample. [Hosted page](https://voice-toolkit-demo.onrender.com) · [Demo video (MP4)](https://github.com/Kakumrkr/voice-toolkit/releases/download/session-11-demo/voice-toolkit-demo.mp4)

**Run the hosted sample on your PC.** With the provider settings in an ignored `.env`, build the Docker image and publish port 7870 to Windows loopback. Open the full invite at `127.0.0.1:7870`. Windows reached both the health check and the Sample board through that port. The Docker preview uses the hosted push-to-talk worker and cloud speech and model providers. [Docker preview commands](README.md#deploy-the-hosted-demo)

**What the browser benchmark showed.** Run `pnpm bench:voice` to inject spoken clips into an isolated Chrome or Edge tab. The latest push-to-talk run matched all 20 expected tool calls, exact arguments and board outcomes. It decoded the first reply audio 3.84 seconds after the clip ended at the median and 4.13 seconds at p95. Speech synthesis took 2.36 seconds to its first chunk at the median. An earlier synthetic hands-free check also interrupted a spoken confirmation and measured a decoded filler at 1.32–1.41 seconds. [Rerun instructions](README.md#benchmark-the-sample-board-in-a-browser) · [Published browser trials](bench/results/voice-rx-9070-xt.json)

**What the physical audio check showed.** The Windows sample completed hands-free turns from a physical microphone, and the worker recorded two interruptions during active replies. The first test exposed a pronunciation bug. Kokoro skipped the words in the quoted board name. The local speech adapter now removes double quotes before synthesis. On the speaker retest the listener heard “Front desk” and confirmed the next turn was their own speech. The worker queued the filler at 1.15 seconds and the reply at 3.79 seconds from its estimate of speech end. [Physical test procedure](README.md#check-hands-free-audio-with-a-physical-microphone-and-speakers)

**What the stopwatch showed.** The earlier offline benchmark used four English commands and twenty recognition trials per engine. Whisper matched all 20 and Nemotron matched 15. Whisper, Qwen and Kokoro reached first audio in 2.54 s at the median and 3.28 s at p95, before browser playback or host actions. Kokoro accounted for most of the delay. [Raw benchmark](bench/results/rx-9070-xt.json)

**Try the salon conversation from Node.** Each page session has a practice diary in SQLite, a database built into Node, and a private journal for confirmations. The worker keeps recent exchanges, the latest choices and the pending proposal in memory until the session disconnects. It drops whole old exchanges as the model's input fills, and traces record how many tokens each model request used. Typed input enters the same turn as recognized speech. On the benchmark PC, `pnpm eval:local` runs Qwen through the two Priyas, the 4 PM move, the blocked 4:30 move with a checked 4:15 alternative, tomorrow's haircut availability and the Friday cancellation proposal. It checks that typing and speaking use the same tools and that a fresh conversation starts empty. [Salon host setup](packages/salon-desk/README.md) · [Conversation tests](packages/salon-desk/test/conversation.test.mjs)

**Try the salon’s spoken decisions.** The recorded tests drive the real salon store, journal and browser SDK without provider keys. Say “yes” after the read-back and the change runs once. Change the time or staff member and the revised details need fresh approval. “Maybe” repeats the read-back once, and speech that interrupts the read-back leaves the booking alone. Ask what changed or say “undo that” and confirm to restore Priya Sharma’s booking to 3 PM. [Salon decision tests](packages/salon-desk/test/decisions.test.mjs)

**What the salon checks cover.** Scripted Chrome runs the same booking and journal code as the live demo. It replays model replies and audio from local fixtures, and checks that the diary stays unchanged while a proposal is pending. It also checks Jordan’s day off, the stylist’s refused cancellation, the Lotus diary boundary, the verbatim client note and reset. A local synthetic live run verified spoken confirmation, tap confirmation and decline through the microphone and host decision paths. The owner approved the desktop and tablet screenshots in both themes. [Scripted checks](scripts/shot/flow.mjs) · [Live checks](scripts/shot/live.mjs) · [Approved screenshots](docs/media/)

**Next milestone.** Session 17 starts speaking short pieces of a reply as they arrive and checks how quickly they reach the browser. The owner runs the 20-turn acoustic check during S17. [Roadmap](docs/ROADMAP.md#s17-streaming-replies) · [Acoustic check procedure](README.md#check-hands-free-audio-with-a-physical-microphone-and-speakers)

### Repository file guide

| Folder | Files and what they do |
| --- | --- |
| Root | `README.md` holds the design, setup, rules and session gates. `PROJECT.md` is this guide. `AGENTS.md` gives Codex its rules, and `.agents/skills/` holds its session-close and UI review procedures. |
| Root | `package.json` pins the tools and defines commands. `pnpm-workspace.yaml` locates packages. `pnpm-lock.yaml` fixes resolved dependencies. `.node-version` selects Node 24 for CI. |
| Root | `tsconfig.json` builds the workspace projects. `tsconfig.base.json` sets strict TypeScript defaults. `biome.json` configures linting. `Dockerfile` and `render.yaml` package the hosted service. `.env.example` lists provider settings. |
| `.github/workflows/` | `ci.yml` runs checks on Linux and Windows and smoke-tests the hosted image on Linux. |
| `docs/` | `DECISIONS.md` records why dependencies and architectural choices were introduced. `ROADMAP.md` holds each session's contract, gate tests and owner checkpoints. |
| `scripts/` | `check-docs.ts` enforces allowed Markdown paths and sizes. `check-licenses.ts` enforces the license allowlist. `policy.test.ts` tests both policies. `tsconfig.json` typechecks the scripts. |
| `scripts/bench/` | `local.ts` compares speech recognizers. `voice.mjs` scores browser actions and reports timings. `chrome.mjs` injects clips into a headless browser and detects decoded reply audio. The report tests check the published evidence. |
| `bench/` | `windows.ps1` prepares assets and launches model, text or voice modes. `windows-assets.json` pins downloads and checksums. `results/` contains the speech-model and browser trial measurements. |
| `packages/action-server/` | `README.md` shows host integration. `package.json` declares exports and Ajv. `tsconfig.json` builds the package. |
| `packages/action-server/src/` | `index.ts` declares actions, validates schemas and exports MCP tool descriptions. `server.ts` authenticates requests and binds them to the current user's permissions and workplace journal. |
| `packages/action-server/src/` | `execution.ts` manages proposals, confirmation, execution, status and undo. `journal.ts` stores claims and audit events in SQLite. `errors.ts` names failures the host can handle. |
| `packages/action-server/src/` | `names.ts` matches visible records and checks follow-up choices. `date-time.ts` resolves calendar phrases and clock changes in the tenant’s time zone. |
| `packages/action-server/test/` | `actions.test.mjs` checks schemas and MCP metadata. `execution.test.mjs` checks confirmation, retries, worker loss and undo. `resolvers.test.mjs` checks names and time zones. `server.test.mjs` checks authentication and tenant isolation. |
| `packages/agent-core/` | `README.md` shows text and voice integration. `package.json` declares exports and worker dependencies. `tsconfig.json` builds the package against the host and browser contracts. |
| `packages/agent-core/src/` | `index.ts` runs the tool loop. `action-client.ts` sends host requests. `conversation.ts` holds room history and manages the prompt budget. `local-model.ts` and `model-stream.ts` check model replies and read token usage. |
| `packages/agent-core/src/` | `voice-room.ts` handles LiveKit turns and disconnects. `voice-playback.ts` queues and interrupts audio. `voice-recording.ts` builds turn traces. `voice-turn.ts` connects speech and typing to the tool loop. `spoken-confirmation.ts` classifies responses and waits for the read-back to finish. |
| `packages/agent-core/demo/` | `server.mjs` starts the Windows sample. `hosted.mjs` and `hosted-http.mjs` start isolated hosted rooms. `http.mjs` serves the page and signs room tokens. `host.mjs` declares board actions and handles card decisions. `local-speech.mjs` and `cloud-speech.mjs` connect the speech providers. |
| `packages/agent-core/test/` | `text.test.mjs` replays model and tool turns against a real host journal. `hands-free.test.mjs` checks prefetch permissions, exact arguments, retries and streamed tool calls. |
| `packages/browser-sdk/` | `README.md` shows JavaScript and React integration. `package.json` declares public entry points and dependencies. `tsconfig.json` builds the SDK with browser types. |
| `packages/browser-sdk/src/` | `index.ts` exports the browser API. `client.ts` and `client-types.ts` cover microphone modes, typed turns, captions and decisions. `connection.ts` handles requests and UI responses. `protocol.ts` checks and encodes room messages. |
| `packages/browser-sdk/src/` | `livekit.ts` connects the microphone, reply audio and room messages. `confirmation-card.ts` renders the action and binds its buttons to the displayed revision. `react.ts` exposes hooks over the SDK state. |
| `packages/browser-sdk/demo/` | `index.html` lays out the local demo. `client.js` wires the board, keyboard, microphone and card. `livekit-global.js` lets the unbundled demo import the local LiveKit script. |
| `packages/browser-sdk/test/` | `client.test.mjs` checks screen snapshots, captions, UI results, confirmation retries and invalid messages. |
| `packages/salon-desk/` | `README.md` shows host setup and fixture records. `demo/` serves the calendar and assistant. `src/host.ts` binds the signed-in staff member to the actions. `src/actions.ts` defines model tools. `src/store.ts` checks and applies diary changes. The conversation and decision tests replay follow-ups and confirmations against the real host. |
