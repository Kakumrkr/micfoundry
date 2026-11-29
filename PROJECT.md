# Voice Toolkit

## What is our goal?

Voice Toolkit lets a signed-in staff member speak to a web app and asks the app to carry out work using that person's access. Pepper is the first intended host. A separate sample app and hosted demo will let developers try the toolkit before integrating it.

Imagine saying “Move Priya’s 3 PM appointment to 4.” The app searches records visible to that staff member and interprets times in their workplace’s time zone. It asks a follow-up question if two records match. When the details are clear, it displays and reads back the exact proposed move. The user confirms, the host applies the change once, and the app can offer undo when the action supports it.

| Part | What it does |
| --- | --- |
| Browser SDK | Opens the microphone, plays the reply, shows captions and confirmation cards, and sends app-selected context such as the active view. Use it from JavaScript or React. |
| LiveKit and WebRTC | Connect the browser and voice worker. Audio travels as a media stream. Small messages carry captions, screen context and UI calls. |
| Voice worker | Whisper turns audio into text. Qwen, served by llama.cpp, reads the request and proposes tools. Kokoro turns the reply into audio. The local setup uses the Radeon GPU through Vulkan for Whisper and Qwen and the CPU for Kokoro. |
| Host action server | Runs inside the app's backend. The host defines permitted actions with JSON Schema, which Ajv checks. The server binds actions to the authenticated user and workplace. SQLite records each exact proposal, execution claim, outcome and undo window. |
| Planned public demo | Cloudflare Pages serves the website, LiveKit Cloud connects media, and Deepgram and Groq are the planned hosted speech and model providers. |

**What makes a change safe?** The model can propose a change. Only the authenticated host can execute it, after an explicit decision bound to the exact proposal. Edits need a new decision. Retries reuse the same request and proposal. Screen fields, tool results and record names are treated as data. Audio and captions stay in memory by default. A retaining adapter requires host opt-in, and adapters must declare a never-train policy.

**What counts as a finished first release?** A one-command sample app, a hosted demo and short video, a roughly ten-minute integration guide, and a rerunnable benchmark for action accuracy and latency. The goal is first audio within 0.8 seconds at the median and 1.5 seconds at the 95th percentile.

## What have we built so far?

**Try the local demo.** On the benchmark PC, use Node 24 and the pinned pnpm. Run `pnpm install --frozen-lockfile` and `pnpm build`, then run `.\bench\windows.ps1 -VoiceDemo` with `-Prepare` the first time. Open the printed link in Chrome or Edge, connect the microphone, and hold the talk button or space bar while speaking. [Demo setup](README.md#run-the-push-to-talk-demo-on-windows)

1. Ask “What view is open?” The browser captures the active view and board name at the start of the turn. The worker sends those fields to Qwen alongside the recognized request.
2. Say “Show tomorrow.” The browser runs its registered view switch and returns the view it actually displayed. Qwen uses the result in its answer. Both speakers’ captions appear as their text completes.
3. Say “Rename the board to Reception.” The host saves the pending proposal and the worker reads it back. The card shows the action and exact fields. Select **Confirm** to apply the rename or **Decline** to close the proposal. The card sends the decision straight to the trusted host route.

```mermaid
flowchart LR
    B[Browser SDK] -->|Microphone and selected screen fields| W[LiveKit voice worker]
    W -->|Whisper text and screen data| M[Qwen tool loop]
    M -->|Registered UI action| B
    B -->|UI result| M
    M -->|Host action proposal| H[Host action server]
    H -->|Exact pending proposal| W
    W -->|Captions, card and Kokoro audio| B
    B -->|Confirm or decline the displayed proposal| H
    H -->|Authenticated execution and recorded outcome| A[Host app data]
    H -->|Recorded status| B
```

**How to integrate an app.** Declare a host action and authenticate every request before querying records or proposing changes. Mount the trusted user route for confirmation and bind the worker’s room and tool adapter to that same staff session. In the browser, register UI-only handlers, supply the selected screen fields and render the SDK state. React apps can use `useVoice`, `useCaptions` and `useConfirmation` with the same client. [Host setup](packages/action-server/README.md) · [Worker setup](packages/agent-core/README.md) · [Browser and React setup](packages/browser-sdk/README.md)

**How a request becomes exact.** The host gives the model each permitted tool's description and input fields. A read handler can find records the user can see, return choices in their displayed order, or convert a local appointment time to a single instant. A follow-up such as “the second one” is checked against the choices the user saw and the records they can still access. The action server uses the same JSON Schema to validate proposed fields and describe tools to Model Context Protocol clients. [Name resolution](packages/action-server/src/names.ts) · [Time resolution](packages/action-server/src/date-time.ts) · [Tool definitions](packages/action-server/src/index.ts)

**How retries and undo work.** The host derives a journal from the authenticated workplace and user. It saves an execution claim before it calls app code. If the worker dies mid-change, a retry can report an uncertain outcome without running the handler again. A host action can attach an undo receipt and a deadline. Undo requires the user’s explicit approval and records its own claim. [Execution and undo](packages/action-server/src/execution.ts)

**How we verify it.** At the root, `pnpm check` checks the docs and dependency licenses, lints and builds the TypeScript packages, and runs the tests. The tests cover stale cards, lost responses, repeat clicks, UI round trips, tenant isolation, ambiguous names and dates, undo, and recovery when a worker exits after changing data. [GitHub Actions](https://github.com/Kakumrkr/voice-toolkit/actions)

**What we tried in Session 8.** Chrome fed five synthetic speech turns through the local LiveKit room, Whisper, Qwen and Kokoro. The browser showed both captions and received reply audio. It answered using the active view before and after a tab switch. Confirming the first rename changed the board, and declining the second kept that name. Release to first decoded browser audio ranged from 3.28 to 5.06 seconds. All three hooks also rendered with React 19.

**What the stopwatch showed.** The earlier offline benchmark used four English commands and twenty recognition trials per engine. Whisper matched all 20 and Nemotron matched 15. Whisper, Qwen and Kokoro reached first audio in 2.54 s at the median and 3.28 s at p95, before browser playback or host actions. Kokoro accounted for most of the delay. [Raw benchmark](bench/results/rx-9070-xt.json)

**Next milestone.** Session 9 adds hands-free turn detection, interruption, brief spoken fillers, prefetching and per-stage timing. Session 8 captions show completed text for each speaker, and its demo confirms by card click. Hosted deployment, Pepper integration and physical microphone and speaker testing remain open.

### Repository file guide

Paths in the table are relative to the folder shown. Generated `dist/` files, installed `node_modules/`, cached models and scratch work under `.notes/` are local outputs.

| Folder | Files and what they do |
| --- | --- |
| Root | `README.md` holds the design, setup, rules and session gates. `PROJECT.md` is this guide. `AGENTS.md` gives Codex the workflow. |
| Root | `package.json` pins the tools and defines commands. `pnpm-workspace.yaml` locates packages. `pnpm-lock.yaml` fixes resolved dependencies. `.node-version` selects Node 24 for CI. |
| Root | `tsconfig.json` builds the workspace projects. `tsconfig.base.json` sets strict TypeScript defaults. `biome.json` configures linting. `.gitignore` excludes generated files, local notes and credentials. |
| `.github/workflows/` | `ci.yml` installs from the lockfile and runs checks on Linux and Windows. |
| `docs/` | `DECISIONS.md` records why dependencies and architectural choices were introduced. |
| `scripts/` | `check-docs.ts` enforces allowed Markdown paths and sizes. `check-licenses.ts` enforces the license allowlist. `policy.test.ts` tests both policies. `tsconfig.json` typechecks the scripts. |
| `scripts/bench/` | `local.ts` runs paired recognizer trials and times speech, model and voice output. `report.test.ts` checks the published statistics against the raw trials. |
| `bench/` | `windows.ps1` prepares assets and launches benchmark, text or voice modes. `windows-assets.json` pins downloads and checksums. `results/rx-9070-xt.json` contains the recorded trials and summaries. |
| `packages/action-server/` | `README.md` shows host integration. `package.json` declares exports and Ajv. `tsconfig.json` builds the package. |
| `packages/action-server/src/` | `index.ts` declares actions, validates schemas and exports MCP tool descriptions. `server.ts` authenticates requests and binds them to the current user's permissions and workplace journal. |
| `packages/action-server/src/` | `execution.ts` manages proposals, confirmation, execution, status and undo. `journal.ts` stores claims and audit events in SQLite. `errors.ts` names failures the host can handle. |
| `packages/action-server/src/` | `names.ts` matches visible records and checks follow-up choices. `date-time.ts` resolves calendar phrases and clock changes in the tenant’s time zone. |
| `packages/action-server/test/` | `actions.test.mjs` checks schemas and MCP metadata. `execution.test.mjs` checks confirmation, retries, worker loss and undo. `resolvers.test.mjs` checks names and time zones. `server.test.mjs` checks authentication and tenant isolation. |
| `packages/agent-core/` | `README.md` shows text and voice integration. `package.json` declares exports and worker dependencies. `tsconfig.json` builds the package against the host and browser contracts. |
| `packages/agent-core/src/` | `index.ts` runs the conversation and tool loop. `local-model.ts` talks to the local model endpoint and checks tool-call responses. |
| `packages/agent-core/src/` | `voice-room.ts` connects to LiveKit and coordinates push-to-talk audio and UI messages. `voice-turn.ts` connects transcription, captions, tools, confirmation read-back and synthesis. |
| `packages/agent-core/demo/` | `server.mjs` launches the private room, serves the browser and issues tokens. `local-speech.mjs` loads local Whisper and Kokoro. `host.mjs` declares the sample board actions and handles trusted card decisions. |
| `packages/agent-core/test/` | `text.test.mjs` replays model and tool turns against a real host journal, including a voice-to-UI-to-confirmation scenario. |
| `packages/browser-sdk/` | `README.md` shows JavaScript and React integration. `package.json` declares public entry points and dependencies. `tsconfig.json` builds the SDK with browser types. |
| `packages/browser-sdk/src/` | `index.ts` exports the browser API. `client.ts` manages connection, microphone turns, captions, decisions and registered UI actions. `protocol.ts` checks and encodes messages shared with the worker. |
| `packages/browser-sdk/src/` | `livekit.ts` connects the microphone, reply audio and room messages. `confirmation-card.ts` renders the action and binds its buttons to the displayed revision. `react.ts` exposes hooks over the SDK state. |
| `packages/browser-sdk/demo/` | `index.html` lays out the local demo. `client.js` wires the board, keyboard, microphone and card. `livekit-global.js` lets the unbundled demo import the local LiveKit script. |
| `packages/browser-sdk/test/` | `client.test.mjs` checks screen snapshots, captions, UI results, confirmation retries and invalid messages. |
