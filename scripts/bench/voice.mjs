import { createHash } from "node:crypto";
import { writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { cpus, release } from "node:os";
import { resolve } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { isDeepStrictEqual, parseArgs } from "node:util";
import {
  click,
  connectSample,
  launch,
  openChrome,
  sampleState,
  startUtterance,
  waitFor,
} from "./chrome.mjs";

const cache = resolve(".notes/bench");
const fixture = (id, text, name, input) => ({
  id,
  text,
  expectedCall: { name, input },
});
const read = fixture("read", "What is the name of this board?", "readBoard", {
  view: "Today",
});
const view = fixture("view", "Show tomorrow.", "showView", {
  view: "Tomorrow",
});
const rename = ["reception", "lobby"].map((label) =>
  fixture(`confirm-${label}`, `Rename the board to ${label}.`, "renameBoard", {
    label,
  }),
);
const decline = fixture(
  "decline",
  "Rename the board to office.",
  "renameBoard",
  { label: "office" },
);

export async function createClips(fixtures, { lexicon = resolve(cache, "lexicon-en-us.txt") } = {}) {
  const require = createRequire(resolve(cache, "package.json"));
  const { OfflineTts } = require("sherpa-onnx-node");
  const voice = (name) => resolve(cache, "kokoro-int8-en-v0_19", name);
  const tts = new OfflineTts({
    model: {
      kokoro: {
        model: voice("model.int8.onnx"),
        voices: voice("voices.bin"),
        tokens: voice("tokens.txt"),
        lexicon,
      },
      provider: "cpu",
      numThreads: 4,
    },
    maxNumSentences: 1,
  });
  const clips = new Map();
  for (const { id, text } of fixtures) {
    const audio = await tts.generateAsync({ text, sid: 0, speed: 1 });
    if (audio.sampleRate !== 24_000 || !audio.samples.length)
      throw new Error(`Invalid fixture audio for ${id}`);
    const pcm = Buffer.from(
      Int16Array.from(audio.samples, (sample) =>
        Math.round(Math.max(-1, Math.min(1, sample)) * 32767),
      ).buffer,
    );
    clips.set(id, {
      base64: pcm.toString("base64"),
      samples: pcm.length / 2,
      pcmSha256: createHash("sha256").update(pcm).digest("hex"),
    });
  }
  return clips;
}

export function startLocalDemo(benchmark = false) {
  let url, hardware;
  const traces = [];
  const calls = [];
  const processHandle = launch(
    "pwsh",
    ["-NoProfile", "-File", "bench/windows.ps1", "-VoiceDemo"],
    (line) => {
      if (line.startsWith("Open http://127.0.0.1:7870/#"))
        url = line.slice(5).trim();
      if (!line.startsWith("{")) return;
      try {
        const record = JSON.parse(line);
        if (record.turn) traces.push(record);
        if (record.benchmarkCall) {
          const { name, input } = record.benchmarkCall;
          let parsed;
          try {
            parsed = JSON.parse(input);
          } catch {
            parsed = input;
          }
          calls.push({ name, input: parsed });
        }
        if (record.benchmarkHardware) hardware = record.benchmarkHardware;
      } catch {}
    },
    { ...process.env, VOICE_TOOLKIT_BENCH: benchmark ? "1" : "0" },
  );
  return {
    ...processHandle,
    traces,
    calls,
    async ready() {
      await waitFor(
        () => {
          processHandle.check();
          return url;
        },
        "local demo to start",
        240_000,
      );
      return { url, hardware };
    },
  };
}

export function scoreAction(expected, row) {
  const { expectedCall } = expected;
  const { before, observed, after } = row;
  if (!isDeepStrictEqual(row.calls, [expectedCall])) return false;
  if (expected.id === "read")
    return (
      observed.replyMatchedBoard &&
      observed.board === before.board &&
      observed.view === before.view &&
      !observed.card
    );
  if (expected.id === "view")
    return (
      before.view === "Today" &&
      observed.view === "Tomorrow" &&
      observed.board === before.board &&
      !observed.card
    );
  if (
    !isDeepStrictEqual(observed.card, expectedCall) ||
    observed.board !== before.board
  )
    return false;
  if (expected.id === "decline")
    return (
      after.board === before.board &&
      after.decision === "Rename declined." &&
      !after.card
    );
  const { label } = expectedCall.input;
  return (
    before.board !== label &&
    after.board === label &&
    after.decision === `Board renamed to ${label}.` &&
    !after.card
  );
}

const workerMetrics = {
  endpointWaitMs: ["endpoint", "atMs"],
  sttMs: ["stt-final", "durationMs"],
  llmFirstTokenMs: ["llm-first-token", "durationMs"],
  llmWorkMs: ["llm-complete", "durationMs", true],
  toolWorkMs: ["tool", "durationMs", true],
  ttsFirstAudioMs: ["tts-first-audio", "durationMs"],
  workerReplyAudioMs: ["reply-first-audio", "atMs"],
};

function percentiles(values) {
  const sorted = values.filter(Number.isFinite).sort((a, b) => a - b);
  const rank = (p) => sorted[Math.ceil(sorted.length * p) - 1] ?? null;
  return { count: sorted.length, p50: rank(0.5), p95: rank(0.95) };
}

export function summarize(rows, fixtures) {
  const expected = new Map(fixtures.map((item) => [item.id, item]));
  const stages = Object.entries(workerMetrics).map(
    ([metric, [stage, key, sum]]) => [
      metric,
      percentiles(
        rows.map(({ worker }) => {
          const values = worker.stages
            .filter((mark) => mark.stage === stage)
            .map((mark) => mark[key]);
          return sum && values.length
            ? values.reduce((total, ms) => total + ms, 0)
            : values[0];
        }),
      ),
    ],
  );
  return {
    turns: rows.length,
    correctActions: rows.filter((row) =>
      scoreAction(expected.get(row.fixture), row),
    ).length,
    completedAudioTurns: rows.filter(
      ({ worker, observed }) =>
        worker.status === "done" && observed.releaseToBrowserAudioMs > 0,
    ).length,
    clipEndToBrowserAudioMs: percentiles(
      rows.map(({ observed }) => observed.clipEndToBrowserAudioMs),
    ),
    releaseToBrowserAudioMs: percentiles(
      rows.map(({ observed }) => observed.releaseToBrowserAudioMs),
    ),
    ...Object.fromEntries(stages),
  };
}

export function passesStreamingGate(summary) {
  const { count, p50, p95 } = summary.clipEndToBrowserAudioMs;
  return summary.turns === 20 && summary.correctActions === 20 &&
    summary.completedAudioTurns === 20 && count === 20 &&
    Number.isFinite(p50) && p50 <= 1000 && Number.isFinite(p95) && p95 <= 1500;
}

async function runTurn(page, demo, expected, clip) {
  const before = await sampleState(page);
  const traceIndex = demo.traces.length;
  const callIndex = demo.calls.length;
  await startUtterance(page, clip.base64);
  const { status, stages } = await waitFor(() => {
    demo.check();
    return demo.traces[traceIndex];
  }, `worker trace for ${expected.id}`);
  await waitFor(async () => {
    const { status } = await sampleState(page);
    return status === "Ready" || status === "Turn failed. Try again.";
  }, `browser turn to finish for ${expected.id}`);
  const { reply, decision, ...observed } = await sampleState(page);
  if (expected.id === "read")
    observed.replyMatchedBoard = reply
      .toLowerCase()
      .includes(before.board.toLowerCase());
  let after = { ...observed, decision };
  if (
    expected.expectedCall.name === "renameBoard" &&
    isDeepStrictEqual(observed.card, expected.expectedCall) &&
    observed.board === before.board
  ) {
    const decision = expected.id === "decline" ? "last" : "first";
    await click(page, `#confirmation button:${decision}-of-type`);
    after = await waitFor(async () => {
      const state = await sampleState(page);
      return (!state.card || state.decision) && state;
    }, `host decision for ${expected.id}`);
  }
  // Let the browser's audio queue settle before measuring the next turn.
  await delay(300);
  return {
    fixture: expected.id,
    before: { board: before.board, view: before.view },
    calls: demo.calls.slice(callIndex),
    observed,
    after: { board: after.board, decision: after.decision, card: after.card },
    worker: { status, stages },
  };
}

async function main() {
  const { values } = parseArgs({
    options: {
      rounds: { type: "string", default: "5" },
      browser: { type: "string" },
    },
  });
  const rounds = Number(values.rounds);
  if (!Number.isInteger(rounds) || rounds < 1 || rounds > 25)
    throw new Error("--rounds must be an integer from 1 through 25");
  if (process.platform !== "win32")
    throw new Error("The local voice benchmark runs on Windows.");
  const demo = startLocalDemo(true);
  let page;
  try {
    const { url, hardware } = await demo.ready();
    const fixtures = [read, view, ...rename, decline];
    const clips = await createClips(fixtures);
    page = await openChrome(url, values.browser);
    console.log(`Connected benchmark browser ${page.version}`);
    await connectSample(page);
    await runTurn(page, demo, read, clips.get(read.id));
    const rows = [];
    for (let round = 1; round <= rounds; round++) {
      await click(page, '[data-view="Today"]');
      for (const expected of [
        read,
        view,
        rename[(round - 1) % rename.length],
        decline,
      ]) {
        const row = {
          round,
          ...(await runTurn(page, demo, expected, clips.get(expected.id))),
        };
        rows.push(row);
        console.log(
          `Round ${round} ${expected.id} ${scoreAction(expected, row) ? "pass" : "miss"} ${row.observed.clipEndToBrowserAudioMs ?? "no"} ms`,
        );
      }
    }
    const summary = summarize(rows, fixtures);
    const report = {
      capturedAt: new Date().toISOString(),
      runtime: {
        ...hardware,
        cpu: cpus()[0]?.model.trim(),
        windows: release(),
        node: process.version,
        browser: page.version,
      },
      protocol: {
        rounds,
        warmupTurns: 1,
        sampleRate: 24_000,
        speakerId: 0,
        mode: "push-to-talk",
        fixtures: fixtures.map((item) => {
          const { samples, pcmSha256 } = clips.get(item.id);
          return { ...item, samples, pcmSha256 };
        }),
      },
      summary,
      rows,
    };
    const output = resolve(cache, "voice-results.json");
    writeFileSync(output, `${JSON.stringify(report, null, 2)}\n`);
    console.log(summary, output);
    if (rounds === 5 && !passesStreamingGate(summary)) {
      console.error("S17 requires 20 correct actions with decoded audio, p50 ≤ 1000 ms and p95 ≤ 1500 ms.");
      process.exitCode = 1;
    }
    if (
      summary.correctActions !== rows.length ||
      summary.completedAudioTurns !== rows.length
    )
      process.exitCode = 1;
  } finally {
    try {
      page?.close();
    } finally {
      demo.close();
    }
  }
}

if (import.meta.main) await main();
