# MicFoundry

## What is our goal?

MicFoundry lets a signed-in staff member speak to a web app and have it carry out work with that person's access. Anyone can run it free on local models or use a provider they choose. The salon desk gives each page session a fresh practice database of made-up salons, staff, clients and appointments.

Imagine saying “Move Priya’s 3 PM appointment to 4.” The app searches records visible to that staff member and interprets times in their workplace’s time zone. It asks a follow-up question if two records match. It remembers the conversation until the page closes or reloads, so “actually, make it 4:30” can revise a pending change. When the details are clear, the salon calendar shows a preview while the agent reads the details back. The user says yes or taps Confirm, and the host applies the change once. “Undo that” asks for fresh approval while undo is open.

| Part | What it does |
| --- | --- |
| Browser SDK | Opens the microphone, plays the reply, displays captions and confirmation cards, and sends the active view. An optional panel inspects a practice turn and exports it for replay. Use the SDK from JavaScript or React. |
| LiveKit and WebRTC | Connect the browser and voice worker. Audio travels as a media stream. Small messages carry typed requests, captions, screen context and UI calls. |
| Voice worker | Whisper recognizes speech. Qwen, served by llama.cpp, reads the request and proposes tools. KittenTTS turns model clauses into audio as they arrive. Whisper and Qwen use the Radeon GPU through Vulkan, and KittenTTS uses the CPU. |
| Host action server | Runs inside the app's backend. The host defines permitted actions with JSON Schema, which Ajv checks. The server binds actions to the authenticated user and workplace. SQLite records each exact proposal, execution claim, outcome and undo window. |
| Hosted sample | Render runs the page, voice worker and confirmation server together. LiveKit Cloud carries the audio, Deepgram recognizes and speaks English, and Groq runs the model that proposes actions. |

**What makes a change safe?** The model can propose a change. Only the authenticated host can execute it, after an explicit decision bound to the exact proposal. Edits need a new decision. Retries reuse the same request and proposal. Screen fields, tool results and record names are treated as data. Audio and captions stay in memory by default. A retaining adapter requires host opt-in, and adapters must declare a never-train policy.

**What can someone use today?** The local salon previews changes, takes a spoken yes and can undo a confirmed change. Developers can inspect a turn, save it as a test and check their app's actions. An invited visitor can try the hosted salon, and anyone can watch the replays and video or install the npm packages. The speed goal is first audio within 0.8 seconds at the median and 1.5 seconds at the 95th percentile.

## What have we built so far?

**Try the salon desk.** Install the workspace with Node 24 and the pinned pnpm, then run `pnpm demo --scripted`. Open the printed link, select **Try saying**, and choose Priya Sharma when the assistant asks which Priya. A dashed appointment appears at 4 PM. Confirm the change and tap **Undo** during the countdown to restore it. **Under the hood** shows the host's steps. Reset restores the practice data and clears the conversation. [Scripted setup](README.md#run-the-scripted-salon-desk)

The Node launcher supports Windows and Linux x64 with a Vulkan-capable GPU. In live mode it downloads fixed versions of the local programs and models and checks each file against its expected fingerprint. Run `pnpm demo`, connect your microphone and hold **Hold to talk** or Space to speak. Say yes after the read-back or use the confirmation buttons. [Live setup](docs/ARCHITECTURE.md#run-the-sample-app-with-a-microphone)

```mermaid
flowchart LR
    B[Sample page and browser SDK] -->|Open the practice page| J[Sample HTTP server]
    J -->|Private room and session credentials| B
    J -->|Private diary and journal per salon session| H[Host action server]
    B -->|Audio or typed requests plus screen context| W[Voice worker]
    W <-->|Recognized text and streamed reply audio| S[Local Whisper and KittenTTS or hosted Deepgram]
    W <-->|Turns, latest choices and pending proposal| C[Room memory]
    W <-->|Request, recent context, tool calls and text as it arrives| M[Local Qwen, hosted Groq or your provider]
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
    H -->|Build static replays with synthetic audio| B
```

**How to integrate an app.** Install the three MIT-licensed packages from npm. They are `@micfoundry/action-server`, `@micfoundry/agent-core` and `@micfoundry/browser-sdk`. Bind a read-only action and the worker’s private room to the signed-in staff session. Use the same browser client from JavaScript or React. For a write, connect the review card to the host’s trusted user route. [Integration quickstart](README.md#add-voice-to-your-app)

**Bring a model provider.** A worker can connect to a provider that speaks the OpenAI chat format. It requires the app to declare that the provider never trains on its data and to say whether the provider keeps it. An app must opt in separately to retention. [Worker setup](packages/agent-core/README.md)

**How a request becomes exact.** The host gives the model each permitted tool's description and input fields. The salon host checks those fields, finds visible records, and interprets times in the salon's own time zone. If the host needs more detail, it returns a question to the model without creating a proposal. Otherwise it saves the record IDs, time and version together with a read-back and a before-and-after preview. The worker speaks that saved sentence and the trusted host route applies the saved details after a yes. [Action server setup](packages/action-server/README.md#mount-in-the-host-backend)

**How retries and undo work.** The host derives a journal from the authenticated workplace and user. It saves an execution claim before it calls app code. If the worker dies mid-change, a retry can report an uncertain outcome without running the handler again. The journal lists up to ten completed changes with their original read-backs and undo state. The same trusted host route handles confirmation and undo and records whether the user spoke or tapped. [Execution and undo](packages/action-server/src/execution.ts)

**How we verify it.** `pnpm check` lints and builds the toolkit, checks documentation, links and licenses, and runs the test suite. CI reads the launch commands from the README and runs them on clean Linux and Windows checkouts. The salon manifest and route checks cover extra identity fields, worker decisions, stale approval and duplicate execution. [Manifest and replay commands](README.md#check-actions-and-replay-scenarios) · [GitHub Actions](https://github.com/Kakumrkr/micfoundry/actions)

**Hosted salon.** Share the full private Render link with a visitor to open a fresh practice diary. One visitor at a time can use push-to-talk or hands-free for five minutes and up to 12 turns. The deployed Chrome check confirmed invitation access, the waiting message and the exact move. The matching Render log recorded recognition seconds, synthesis seconds and model tokens. [Hosted setup](docs/ARCHITECTURE.md#deploy-the-hosted-demo) · [Render evidence](bench/results/salon-render-s20.json)

**What the salon benchmark showed.** `pnpm bench:voice` feeds synthetic speech to the browser microphone track. The RX 9070 XT run checked a diary read, which Priya, a confirmed move and a declined cancellation. All 20 trials matched and decoded audio. From clip end to first decoded audio, the median was 1,551 ms and p95 was 2,198 ms. Both exceed the project's speed targets. [Salon browser trials](bench/results/voice-salon-rx-9070-xt.json)

**Static replay.** Pick the Priya move, Tom Becker’s note or a stylist’s refused cancellation on the public replay site. The build captures the real salon host’s practice responses and pairs them with locally generated speech. Headless Chrome decoded the audio and verified all three deployed flows with zero console errors. The dark-theme walkthrough shows the preview and confirmation with **Under the hood** open. [Public replay](https://kakumrkr.github.io/micfoundry/) · [Video release](https://github.com/Kakumrkr/micfoundry/releases/tag/session-20-demo)

**Save a practice session.** Run `pnpm demo --scripted --devtools` and open **Under the hood** to see what the assistant heard, which tools it asked for, what the host returned and where it spent time. **Save as test** downloads a JSON file that replays the browser turn and checks calls and the final diary in CI. Capture is opt-in and stays in the page session until you save it. [Recorded example](packages/salon-desk/test/scenarios/saved-priya-move.json)

**Try the salon’s spoken decisions.** The recorded tests drive the real salon store, journal and browser SDK without provider keys. Say “yes” after the read-back and the change runs once. Change the time or staff member and the revised details need fresh approval. “Maybe” repeats the read-back once, and speech that interrupts the read-back leaves the booking alone. Ask what changed or say “undo that” and confirm to restore Priya Sharma’s booking to 3 PM. [Salon decision tests](packages/salon-desk/test/decisions.test.mjs)

**What the salon checks cover.** Scripted Chrome checks the export, keyboard controls, contrast and reduced motion across both sizes and themes. The scenario suite uses the real practice diary and confirmation journal with recorded model replies. On the owner's PC, live Qwen passed 32 of 33 scenarios, including the two-Priya follow-up and confirmed undo. It missed the expected result for Jordan's Wednesday diary. Synthetic live audio also verified spoken confirmation, tap confirmation and decline. [Scripted checks](scripts/shot/flow.mjs) · [Scenario checks](packages/salon-desk/test/scenarios.test.mjs) · [Live checks](scripts/shot/live.mjs)

**First release.** The three npm packages share version `0.1.0`. A fresh app installed them from npm and played a recorded turn with the real salon database and journal. GitHub gave npm a short-lived identity tied to the workflow, and npm recorded the tag and build provenance for each package. Dependabot opens weekly pull requests for minor and patch versions only. A major version can change a library's API, so it waits for a planned change. Two are open: TypeScript 7 and LiveKit's Node SDK 1.x. LiveKit 1.x removes the audio stream `close()` method the worker uses, and its fix needs the live microphone checks on the owner's PC. [Release](https://github.com/Kakumrkr/micfoundry/releases/tag/v0.1.0) · [Release workflow](.github/workflows/release.yml) · [Dependabot settings](.github/dependabot.yml)

**Next milestone.** Collect feedback from the first app integrations and review starter contributions. The launch roadmap is complete, and the first outside contribution has been merged. Starter issues remain open for new contributors. [Starter issues](https://github.com/Kakumrkr/micfoundry/labels/good%20first%20issue) · [Roadmap](docs/ROADMAP.md#done)

### Repository file guide

| Folder | Files and what they do |
| --- | --- |
| Root | `README.md` is the landing page and quickstart. `PROJECT.md` is this guide. `AGENTS.md` and `.agents/skills/` hold workspace rules and procedures. `CONTRIBUTING.md`, `SECURITY.md`, `CODE_OF_CONDUCT.md` and `CHANGELOG.md` describe participation and releases. |
| Root | `package.json`, `pnpm-lock.yaml` and `.node-version` pin the tooling and dependencies. `Dockerfile`, `render.yaml`, and `.env.example` describe the hosted service and its provider settings. |
| `.github/workflows/` | `ci.yml` checks Linux and Windows. `pages.yml` verifies and deploys the replays. `codeql.yml` scans code and workflows. `release.yml` verifies archives and uses approved version tags to publish. |
| `docs/` | `ARCHITECTURE.md` explains the design and invariants. `BENCHMARKS.md` explains measurements and how to repeat them. `DECISIONS.md` records changes and `ROADMAP.md` holds the gates. |
| `scripts/` | `demo.mjs` starts the salon. `check-pack.mjs` inspects, dry-runs and installs the package archives. `check-scripted.mjs` runs a recorded turn. Policy scripts enforce the documentation and license rules. |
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
| `packages/salon-desk/` | The sample serves local, hosted and replay modes. `src/host.ts` binds actions to signed-in staff and `src/store.ts` applies diary changes. `demo/build-pages.mjs` generates the static site and `test/scenarios/` contains recorded model replies. |
