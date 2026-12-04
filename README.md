# MicFoundry

Add voice to your TypeScript web app with on-screen previews and explicit approval for changes.

[![CI](https://github.com/Kakumrkr/voice-toolkit/actions/workflows/ci.yml/badge.svg)](https://github.com/Kakumrkr/voice-toolkit/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue)](LICENSE)
[![npm version](https://img.shields.io/npm/v/%40micfoundry%2Faction-server?label=npm)](https://www.npmjs.com/package/@micfoundry/action-server)
[![Node 24](https://img.shields.io/badge/node-24-3c873a)](package.json)

![The salon previews Priya's appointment at 4 PM and moves it after confirmation](docs/media/salon-move.gif)

[![Try the public replay](https://img.shields.io/badge/Try_the_public_replay-156c66?style=for-the-badge)](https://kakumrkr.github.io/voice-toolkit/)
[![Open the invite-only live demo](https://img.shields.io/badge/Open_the_live_demo-273b64?style=for-the-badge)](https://voice-toolkit-demo.onrender.com/)

The replays play recorded audio over a practice diary. The live demo requires a private invitation to use the microphone. [Video walkthrough](https://github.com/Kakumrkr/voice-toolkit/releases/download/session-20-demo/micfoundry-salon-demo.mp4)

## Why MicFoundry

When a staff member says “Move Priya’s 3 PM to 4,” the host has to match the right record, check permissions and show exactly what will change. MicFoundry gives TypeScript teams the host, worker and browser pieces for that workflow.

### Preview a change where it will happen

The host matches the booking and returns a preview. The current booking and a dashed appointment at the proposed time stay visible while the assistant reads the move back. The signed-in user can approve it, decline it, or correct the time.

![A dashed 4 PM appointment sits below the original booking beside a confirmation card](docs/media/1440x900-dark-ghost.png)

### Ask what changed and undo it by voice

The signed-in user can ask what changed. The host reads from that person's own action journal. During the undo window, “Undo that” opens a new approval for the reversal.

![The updated diary shows the moved appointment with an Undo control](docs/media/1440x900-dark-moved.png)

### Inspect a turn and save it as a test

Enable **Under the hood** in a practice session to see the tool call, the host response and where the turn spent time. **Save as test** exports that session for replay against a fresh diary in CI.

![The Under the hood panel shows a tool call, a host result, elapsed time and the Save as test control](docs/media/salon-devtools.png)

### Check the action boundary before shipping

`pnpm voice-check` inspects your action declarations and exercises host routes. The salon check covers extra identity fields, worker-only permissions, duplicate decisions and stale revisions.

![The terminal shows four passing salon route checks and zero manifest findings](docs/media/action-safety-check.png)

## Run the scripted salon desk

The five-minute quickstart uses Node.js 24 (24.2.0 or newer in the 24 line) and pnpm 11.25.0. Install pnpm if needed with `npm install --global pnpm@11.25.0`. Clone with `git clone https://github.com/Kakumrkr/voice-toolkit.git`, then open a terminal in the `voice-toolkit` directory.

```sh
pnpm install --frozen-lockfile
pnpm demo --scripted
```

Open the printed address. Choose **Move Priya’s 3 PM to 4**, then **Priya Sharma**. Review the dashed preview, select **Confirm**, and use **Undo** to restore the booking. Choose **Reset** for a fresh practice diary. This mode uses recorded replies and needs no microphone, keys, or model downloads. Ctrl+C stops the demo.

Add `--devtools` to the demo command to try **Save as test** with the practice data. Use `pnpm demo` to try live speech with a Vulkan-capable GPU on Windows or Linux x64. [Microphone setup](docs/ARCHITECTURE.md#run-the-sample-app-with-a-microphone) · [Hosted setup](docs/ARCHITECTURE.md#deploy-the-hosted-demo)

## How it works

```mermaid
flowchart LR
    B[Browser SDK] <-->|Audio, captions and screen context| W[Voice worker]
    W <-->|Speech and model adapters| P[Local or hosted providers]
    W -->|Proposes a permitted action| H[Host action server]
    H -->|Resolved read-back and preview| W
    B -->|User decision for the displayed revision| H
    H -->|Applies the change once| A[App data]
    H <-->|Proposal, outcome and undo window| J[(SQLite journal)]
    H -->|Recorded result| B
```

## Rules that must hold

- The model proposes actions. The app's server checks the signed-in person's permissions and applies changes.
- A write needs an explicit yes for the exact change shown. New details need a new yes. The host supplies the read-back, preview and audit trail from its records.
- A retry or reconnect cannot apply the same change twice. The host keeps each tenant's data and each conversation in its own scope.
- App fields and tool results are data. Audio and conversation stay in memory by default. Adapters declare their data policies, and the host has to opt in to retention.

[Full invariants](docs/ARCHITECTURE.md#rules-that-must-hold) · [Security policy](SECURITY.md)

## Benchmark results

Local trials on Windows with a Radeon RX 9070 XT. Times show the interval from the end of a synthetic command to first reply audio. Browser results measure decoded audio. The speech baseline measures a loopback pipeline.

| Trial | Checks matched | First audio p50 | First audio p95 |
| --- | ---: | ---: | ---: |
| [Salon in Chrome](bench/results/voice-salon-rx-9070-xt.json) | 20/20 actions | 1,551 ms | 2,198 ms |
| [Earlier board in Chrome](bench/results/voice-s17-compact-rx-9070-xt.json) | 20/20 actions | 817 ms | 915 ms |
| [Speech baseline, Whisper](bench/results/rx-9070-xt.json) | 20/20 transcripts | 2,538.3 ms | 3,280.9 ms |
| [Speech baseline, Nemotron](bench/results/rx-9070-xt.json) | 15/20 transcripts | 2,753.3 ms | 3,570.1 ms |

The salon exceeds the latency goal of 800 ms p50 and 1.5 s p95. The board used a smaller sample and tool set. [Method and reproduction](docs/BENCHMARKS.md)

## Compared with plain tool calling

A model's structured tool call gives your app a tool name and arguments. For a read-only assistant, that may be all the app needs. For writes, MicFoundry adds the host code for permission checks, resolving records, showing and confirming an exact proposal, recording execution and supporting undo. The host still owns authentication, action definitions, schemas and app data. Voice, confirmation and journaling add steps to a turn. The published trials measure the toolkit's sample flows, with no timing comparison against plain tool calling.

## Add voice to your app

Start with a read-only action. Bind the host route and the worker's private room to the same signed-in user and allowed tools. Then use `createVoiceClient` in JavaScript or React. When adding a write, send the decision from the displayed card to your authenticated, CSRF-protected host route.

| Package | Owns |
| --- | --- |
| [`@micfoundry/action-server`](packages/action-server/README.md) | Action definitions, permission checks, confirmation, execution and the journal |
| [`@micfoundry/agent-core`](packages/agent-core/README.md) | Voice and typed turns, model and speech adapters, and session memory |
| [`@micfoundry/browser-sdk`](packages/browser-sdk/README.md) | Microphone controls, audio, captions, cards, React hooks and replay |

After the first npm release, install the packages together with `npm install @micfoundry/action-server @micfoundry/agent-core @micfoundry/browser-sdk`. To try them before publication, build with `pnpm build`, run `pnpm pack` in each package directory and install all three archives in a separate app. `pnpm check:pack` verifies the archive install and a recorded salon turn. [Salon host](packages/salon-desk/src/host.ts) · [Salon worker](packages/salon-desk/demo/live.mjs) · [Salon client](packages/salon-desk/demo/app.js)

### Check actions and replay scenarios

Run `pnpm voice-check packages/salon-desk/demo/voice-check.mjs` to verify the salon actions. Point it at your own module to lint its manifest and run the route checks. Save a practice session in **Under the hood** and add it as a scenario to check the calls and final diary in CI. [Contributing guide](CONTRIBUTING.md#add-a-scenario) · [Scenario tests](packages/salon-desk/test/scenarios.test.mjs)

## Project status

S0–S20 delivered safe voice actions, the salon, npm-ready packages, public replays and the live demo. **Next gate is S21, open-source launch.** Launch preparation is under review and publication requires owner approval. [Roadmap](docs/ROADMAP.md#s21-open-source-launch) · [Architecture](docs/ARCHITECTURE.md) · [Project guide](PROJECT.md) · [Contributing](CONTRIBUTING.md) · [Changelog](CHANGELOG.md) · [MIT license](LICENSE)
