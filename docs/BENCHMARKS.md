# Benchmarks

The measurements use the owner's Windows PC and Radeon RX 9070 XT. Benchmark runs and live Qwen evals belong on that machine. CI checks the committed results against their raw trials and tests the recorded scenarios with the real host and journal. [Landing-page results](../README.md#benchmark-results)

## Benchmark the salon desk in a browser

Use Windows with Node 24, the pinned pnpm, PowerShell 7, and Chrome or Edge. From the repository root run `pnpm bench:voice`. `--rounds 1` selects a quick check and `--browser "C:\path\to\chrome.exe"` selects a browser. The command writes `.notes/bench/voice-salon-results.json`.

An isolated browser sends synthetic speech into its microphone track. After one warm-up it runs five rounds of four scenarios. These cover reading an appointment, clarifying which Priya, confirming a move, and declining a cancellation. The report records time to first decoded reply audio from both clip end and button release, alongside worker stage timings, nearest-rank percentiles, and the model hash. The salon matched all 20 actions and decoded audio for every trial. [Raw salon trials](../bench/results/voice-salon-rx-9070-xt.json) · [Report test](../scripts/bench/salon-voice-report.test.mjs)

The goal is under 800 ms p50 and 1.5 s p95 from end of speech to first audio. The salon browser run recorded 1,551 ms p50 and 2,198 ms p95 from clip end. The speaker and room acoustics are outside this synthetic browser measurement. The earlier board used a smaller sample and a different tool definition. Its browser run scored 20 of 20 at 817 ms p50 and 915 ms p95. The separate accepted hands-free acoustic recording covered seven command-and-reply pairs including warm-up. [Board browser trials](../bench/results/voice-s17-compact-rx-9070-xt.json) · [Acoustic timings](../bench/results/voice-s17-acoustic-rx-9070-xt.json)

## Reproduce the local speech benchmark

On Windows x64 with Node 24, npm and PowerShell, make the RX 9070 XT available as Vulkan0. Run this command at the repository root for the first run.

```powershell
.\bench\windows.ps1 -Prepare
```

The runner downloads about 6.5 GB of pinned runtime and model files, verifies their SHA-256 sums, and installs the speech bindings under `.notes/bench/`. For subsequent runs use `.\bench\windows.ps1`. The runner starts a temporary local llama.cpp server and writes raw trials and percentiles to `.notes/bench/results.json`. The committed file is a reviewed copy. [Raw speech trials](../bench/results/rx-9070-xt.json) · [Pinned assets](../bench/windows-assets.json)

Each recognizer gets one uncounted warm-up, then five rounds of four synthetic requests. The runner alternates engine order, streams 160 ms chunks to Nemotron at playback speed, and gives Whisper the whole clip at its known end. It times the final transcript after that boundary, Qwen's first visible text and full reply on loopback, and Kokoro's first audio chunk. The combined time includes waiting for Qwen to finish before synthesis begins. This test measures a loopback pipeline. Browser, microphone, WebRTC and real actions are covered separately. The p95 is the 19th fastest of 20 trials per recognizer. [Speech runner](../scripts/bench/local.ts)

## Scenario accuracy

Run `pnpm eval:local` on the owner's PC with the pinned local Qwen model. The salon scenario run passed 32 of 33 cases. The missed case was the Wednesday day-off lookup. CI uses recorded model replies and verifies exact action calls, arguments, and the final diary. [Scenario test](../packages/salon-desk/test/scenarios.test.mjs) · [Roadmap evidence](ROADMAP.md#done)
