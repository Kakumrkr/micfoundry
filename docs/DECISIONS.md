# Decisions

## 2026-11-27 — Workspace toolchain

Use TypeScript for strict builds, Biome for linting, and Node 24 with its test runner and `@types/node` for repository checks.
These development dependencies support the three private ESM packages without adding runtime dependencies.
Replaces the empty repository’s manual checks.

## 2026-11-27 — Local speech baseline

Use whisper.cpp base.en on Vulkan for short English staff commands. It finalized faster and matched more reference transcripts on the four synthetic requests in [the paired benchmark](../bench/results/rx-9070-xt.json).
The Windows benchmark uses isolated sherpa-onnx Node bindings for Nemotron and Kokoro, the Vulkan whisper.node binding, and a pinned llama.cpp server for Qwen.
Replaces the open speech-recognition choice. Keep Nemotron as the streaming comparator for longer utterances.

## 2026-11-27 — Host action declarations

Use one JSON Schema for local proposal validation and MCP tool discovery. Ajv 8 compiles the host’s schemas and checks arguments without coercing them.
The host declares each effect and can require confirmation for a read. Every write and destructive action requires confirmation.
This settles the previously open action declaration format.

## 2026-11-27 — Durable execution claims

Use Node's built-in SQLite support to commit the exact proposal, execution or undo claim, and corresponding audit events before calling host code.
A retry can observe that a handler started even across a restart. If the host outcome is uncertain, keep the request closed to replay and reconcile it with the host.
This settles the storage choice for Session 3 without adding a package.

## 2026-11-29 — Text worker and host contract

The worker uses the action-server workspace package for shared proposal and schema types. Node fetch carries model and host requests.
Replay model responses against the real host journal in CI and run the same inventory scenario against local Qwen for inference evidence.
This replaces the agent-core skeleton without introducing a third-party runtime dependency.

## 2026-11-29 — Local push-to-talk media

Use LiveKit Server, livekit-client and @livekit/rtc-node for a private room on the demo PC. The worker uses LiveKit’s RTC primitives so the button controls the turn boundary directly.
Reuse the benchmark speech bindings and the text worker. The demo grants access to one local listener and exposes no host actions.
The license check accepts the zero-clause BSD license and conjunctions only when every required license is allowed.

## 2026-11-29 — Browser session and React hooks

Use typed LiveKit data messages for captions, screen context and UI calls. The browser submits confirmation through the existing trusted host route.
Agent core imports the browser SDK's dependency-free protocol entry point so both sides validate the same messages.
React is an optional peer. React and its TypeScript types are development dependencies for building and checking hooks over the vanilla SDK store.

## 2026-11-29 — Local speech detection

Use the MIT-licensed Silero ONNX model through the existing sherpa-onnx binding for hands-free speech boundaries and barge-in on CPU. Pin its download by SHA-256.
The worker keeps button-driven recording available and uses a short silence threshold in hands-free mode. [Silero license](https://github.com/snakers4/silero-vad/blob/master/LICENSE)

## 2026-11-29 — Single-service hosted sample

Use Render Free Docker hosting for the page, persistent room connection and trusted decision route. LiveKit Cloud carries media, Deepgram handles speech with model improvement disabled, and Groq runs GPT-OSS 20B with Zero Data Retention.
Invite links, room and journal isolation, and short session limits keep the sample board usable on limited free quotas.
Replaces the planned Cloudflare Pages and LiveKit Cloud agent split. Reuses the workspace packages and Node APIs without adding dependencies.

## 2026-11-30 — Standalone open-source v2

The toolkit stands alone as an open-source project, with a salon desk sample in a private `salon-desk` workspace package (seeded in-memory `node:sqlite` practice data, no new dependency), memory for one page session, spoken confirmation and streaming replies. It adds ghost previews, spoken undo, voice devtools and a manifest safety check.
The owner's budget stays at $0 (local models, free plans and the Deepgram signup credit); adopters bring their own provider keys.
Replaces the goal of serving one specific product as the first host, and the board as the main sample.

## 2026-11-30 — Roadmap file and Codex skills

Session contracts move from AGENTS.md to docs/ROADMAP.md (300-line cap), so the instructions Codex always loads stay small; Codex stops reading project docs past 32 KiB.
Repository skills in `.agents/skills/<name>/SKILL.md` (80 lines each) hold the session-close and UI review procedures and load only when used. The doc policy allows exactly these paths.
Replaces the contracts in AGENTS.md and the rule against committing any plan, for this one roadmap.

## 2026-11-30 — Host-prepared proposals

An optional read-only preparation step resolves model arguments before the host journals the canonical input, read-back and preview. Prepared proposals keep a digest of the original arguments for retries.
Clarification returns tool data without a new journal revision. This extends the existing confirmation flow and keeps prior journals readable.

## 2026-11-30 — Conversation memory belongs to a room

Keep whole exchanges in worker memory, with the latest choices and pending proposal kept separately so they survive trimming.
Fit the prompt using its character count and observed provider usage. Report one token count per request and clear the room memory on disconnect.
Replaces the one-message voice prompt. Typed and recognized utterances share the same tool loop.

## 2026-11-30 — Spoken decisions use the trusted user route

Classify spoken decisions in worker code and open the decision window when the current read-back finishes playing. The opted-in browser checks the exact visible card and sends the decision through the same authenticated route as a tap.
The journal records the decision source and provides completed changes for history and confirmed undo. No new dependency.

## 2026-12-01 — Scripted salon uses the live host boundary

Replay timed worker messages and locally recorded reply audio through the browser SDK. The scripted provider returns fixture model replies while the salon host, diary and journal enforce the same rules as live mode.
Use plain browser modules, CSS and inline SVG for the page and Chrome DevTools for browser checks. No new dependencies.

## 2026-12-02 — Stream voice under one turn cancellation signal

Synthesize model clauses as they arrive and pass PCM chunks directly to room playback. Confirmations still speak the host's complete read-back and arm after playout.
Use Node's WebSocket for Deepgram recognition and fetch for Aura audio. The hosted worker opens recognition on speech and mutes the browser after inactivity. No new dependencies.

## 2026-12-02 — Reduce first-audio latency in the local demo

Run the Apache-2.0 KittenTTS Nano model with eight CPU threads through the existing sherpa-onnx binding. Keep the English lexicon and shorten the quiet lead-in before speaking.
Kokoro still supplies benchmark input and the offline reference. The board uses short action selections from the same Qwen 9B weights, then renders verified results in app code. The full tool loop handles other requests and the salon.
The owner accepted one acoustic recording for S17. The timing report records the seven observed pairs, and the 20-turn browser run supplies the gate percentiles.

## 2026-12-02 — Keep session capture opt-in and replay it through the host

Keep transcripts, model replies and host results in a per-session inspector that the host explicitly enables. Ordinary traces continue to carry timings and identifiers.
Use a versioned JSON download for both the browser packet playback and tests that replay model replies against a fresh SQLite diary and journal. No new dependencies.

## 2026-12-03 — Package the toolkit as MicFoundry under MIT

Use MicFoundry with the `@micfoundry` npm scope and the MIT license. The owner picked a name tied to voice and a permissive license with simple attribution terms.
The action server, agent core and browser SDK are publishable. The salon is a private practice sample.
The Node launcher uses pinned local tools, including the MIT Whisper and Apache-2.0 sherpa-onnx bindings for Linux x64. This replaces the private `@voice-toolkit` scope and Windows-only demo command.

## 2026-12-03 — Build the static salon replay from the practice host

Generate the replay packets and diary snapshots through the salon host and its SQLite journal at build time. The deployed page plays those packets and locally synthesized PCM WAV clips through the browser replay transport without provider keys.
The Render image reuses the salon server over LiveKit and gates provider calls from Groq response headers. No new dependencies.

## 2026-12-03 — Separate launch documentation from architecture

Keep README as the landing page. Extend the Markdown allowlist to named architecture, benchmark, community and pull request documents with individual line caps.
Add Marked 18.3.0 (MIT, development only) for GitHub-style Markdown link checks. Node has no Markdown parser, and links in nested images, references and code blocks need lexical parsing.
Replaces the pre-launch Markdown allowlist. Launch drafts stay in ignored notes.
