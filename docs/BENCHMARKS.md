# Benchmarks

The measurements use the owner's Windows PC and Radeon RX 9070 XT. Benchmark runs and live Qwen evals belong on that machine. CI checks the committed results against their raw trials and tests the recorded scenarios with the real host and journal. [Landing-page results](../README.md#benchmark-results)

## Benchmark the salon desk in a browser

Use Windows with Node 24, the pinned pnpm, PowerShell 7, and Chrome or Edge. From the repository root run `pnpm bench:voice`. `--rounds 1` selects a quick check and `--browser "C:\path\to\chrome.exe"` selects a browser. The command writes `.notes/bench/voice-salon-results.json`.

An isolated browser sends synthetic speech into its microphone track. After one warm-up it runs five rounds of four scenarios. These cover reading an appointment, clarifying which Priya, confirming a move, and declining a cancellation. The report records time to first decoded reply audio from both clip end and button release, alongside worker stage timings, nearest-rank percentiles, and the model hash. The salon matched all 20 actions and decoded audio for every trial. [Raw salon trials](../bench/results/voice-salon-rx-9070-xt.json) · [Report test](../scripts/bench/salon-voice-report.test.mjs)

The goal is under 800 ms p50 and 1.5 s p95 from end of speech to first audio. The salon browser run recorded 1,551 ms p50 and 2,198 ms p95 from clip end. The speaker and room acoustics are outside this synthetic browser measurement. The earlier board used a smaller sample and a different tool definition. Its browser run scored 20 of 20 at 817 ms p50 and 915 ms p95. The separate accepted hands-free acoustic recording covered seven command-and-reply pairs including warm-up. [Board browser trials](../bench/results/voice-s17-compact-rx-9070-xt.json) · [Acoustic timings](../bench/results/voice-s17-acoustic-rx-9070-xt.json)

### Read the salon benchmark report

Use the checked-in [salon result JSON](../bench/results/voice-salon-rx-9070-xt.json) as the source for published salon figures. It includes the runtime and protocol metadata, an overall `summary`, and one `rows[]` entry per measured trial. The checked-in report has 20 measured turns: five rounds of four fixtures.

Start with these two end-to-end latency fields in `summary`:

| Field | Clock starts at | Clock stops at |
| --- | --- | --- |
| `clipEndToBrowserAudioMs` | End of the synthetic speech clip | First decoded reply audio in the browser |
| `releaseToBrowserAudioMs` | Push-to-talk button release | First decoded reply audio in the browser |

Each summary metric has `count`, `p50`, and `p95`. `p50` is the median. `p95` is the nearest-rank 95th percentile, not the maximum; with 20 valid trials it is the 19th value after sorting. In this checked-in run, clip-end latency is 1,551 ms p50 / 2,198 ms p95, while button-release latency is 1,360 ms p50 / 2,043 ms p95. These values describe this recorded machine, model, and browser run, not a general hardware-independent guarantee.

To inspect an individual trial, open its object in `rows[]`. The useful fields are:

| Field | Meaning |
| --- | --- |
| `round` and `fixture` | Round number and scenario ID (`read`, `which-priya`, `move-confirmed`, or `cancel-declined`) |
| `observed` | The two end-to-end browser latency measurements for that trial |
| `checks` | Boolean functional checks for the action, reply, pending state, and, when relevant, decision |
| `worker.status` | Whether the worker completed the turn |
| `worker.stages[]` | Ordered worker events, each with a `stage`, elapsed `atMs`, and, when available, `durationMs` |

Use the stage names to find which part of a turn took time:

| Part | Stage in `worker.stages[]` | Summary metric |
| --- | --- | --- |
| Recognition | `stt-final` | `sttMs` |
| Model | `llm-first-token`, `llm-complete` | `llmFirstTokenMs`, `llmWorkMs` |
| Tools / host actions | `tool` | `toolWorkMs` |
| Speech synthesis | `tts-first-audio` | `ttsFirstAudioMs` |

`atMs` is the event's elapsed timestamp from speech end; `durationMs` is the event duration. The summary uses the first matching event for recognition, first model token, and first synthesized audio. It adds all `llm-complete` durations for `llmWorkMs` and all `tool` durations for `toolWorkMs` within each turn, then calculates percentiles across turns. `promptTokens`, when present, records the prompt-token count for an `llm-complete` event. The `endpoint` and `reply-first-audio` events also feed `endpointWaitMs` and `workerReplyAudioMs` in the summary.

To print the slowest trial by clip-end latency, save this as `find-slowest.mjs` in the repository root and run `node find-slowest.mjs`:

```js
import { readFileSync } from "node:fs";

const report = JSON.parse(
  readFileSync("bench/results/voice-salon-rx-9070-xt.json", "utf8"),
);
const slowest = [...report.rows].sort(
  (a, b) =>
    b.observed.clipEndToBrowserAudioMs -
    a.observed.clipEndToBrowserAudioMs,
)[0];
console.log(JSON.stringify(slowest, null, 2));
```

To find the slowest button-release trial instead, replace both occurrences of `clipEndToBrowserAudioMs` in the sort with `releaseToBrowserAudioMs`. Then compare the `observed` latency with the `worker.stages` durations and check whether the functional flags in `checks` passed. For example, the slowest clip-end trial in the checked-in file is round 2, `cancel-declined`, at 2,209 ms; its action, reply, pending, and decision checks all passed. Its 2,209 ms maximum is slightly above the report's 2,198 ms p95, which is expected because p95 is not the maximum.

## Reproduce the local speech benchmark

On Windows x64 with Node 24, npm and PowerShell, make the RX 9070 XT available as Vulkan0. Run this command at the repository root for the first run.

```powershell
.\bench\windows.ps1 -Prepare
```

The runner downloads about 6.5 GB of pinned runtime and model files, verifies their SHA-256 sums, and installs the speech bindings under `.notes/bench/`. For subsequent runs use `.\bench\windows.ps1`. The runner starts a temporary local llama.cpp server and writes raw trials and percentiles to `.notes/bench/results.json`. The committed file is a reviewed copy. [Raw speech trials](../bench/results/rx-9070-xt.json) · [Pinned assets](../bench/windows-assets.json)

Each recognizer gets one uncounted warm-up, then five rounds of four synthetic requests. The runner alternates engine order, streams 160 ms chunks to Nemotron at playback speed, and gives Whisper the whole clip at its known end. It times the final transcript after that boundary, Qwen's first visible text and full reply on loopback, and Kokoro's first audio chunk. The combined time includes waiting for Qwen to finish before synthesis begins. This test measures a loopback pipeline. Browser, microphone, WebRTC and real actions are covered separately. The p95 is the 19th fastest of 20 trials per recognizer. [Speech runner](../scripts/bench/local.ts)

## Scenario accuracy

Run `pnpm eval:local` on the owner's PC with the pinned local Qwen model. The salon scenario run passed 32 of 33 cases. The missed case was the Wednesday day-off lookup. CI uses recorded model replies and verifies exact action calls, arguments, and the final diary. [Scenario test](../packages/salon-desk/test/scenarios.test.mjs) · [Roadmap evidence](ROADMAP.md#done)
