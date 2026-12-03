import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { passesStreamingGate, scoreAction, summarize } from "./voice.mjs";

test("the streaming benchmark requires all twenty actions and both latency targets", () => {
  const summary = {
    turns: 20, correctActions: 20, completedAudioTurns: 20,
    clipEndToBrowserAudioMs: { count: 20, p50: 1000, p95: 1500 },
  };
  assert.equal(passesStreamingGate(summary), true);
  assert.equal(passesStreamingGate({ ...summary, correctActions: 19 }), false);
  for (const [metric, value] of [["count", 19], ["p50", 1001], ["p95", 1501], ["p95", null]]) {
    assert.equal(passesStreamingGate({
      ...summary, clipEndToBrowserAudioMs: { ...summary.clipEndToBrowserAudioMs, [metric]: value },
    }), false);
  }
});

test("published browser benchmark covers each board outcome and reproduces its summary", () => {
  const report = JSON.parse(
    readFileSync(
      new URL("../../bench/results/voice-rx-9070-xt.json", import.meta.url),
      "utf8",
    ),
  );
  const {
    rows,
    protocol: { fixtures, rounds },
    summary,
  } = report;
  assert.equal(rows.length, rounds * 4);
  for (let round = 1; round <= rounds; round++) {
    const trials = rows.filter((row) => row.round === round);
    assert.deepEqual(
      trials.map(({ fixture }) => fixture),
      [
        "read",
        "view",
        round % 2 ? "confirm-reception" : "confirm-lobby",
        "decline",
      ],
    );
    assert.equal(trials[2].after.board, trials[3].before.board);
    assert.equal(trials[3].after.board, trials[3].before.board);
  }
  for (const { worker, observed } of rows) {
    assert.equal(worker.status, "done");
    for (const stage of [
      "endpoint",
      "stt-final",
      "llm-first-token",
      "llm-complete",
      "tool",
      "tts-first-audio",
      "reply-first-audio",
    ]) {
      assert.ok(
        worker.stages.some((mark) => mark.stage === stage),
        stage,
      );
    }
    assert.ok(
      observed.clipEndToBrowserAudioMs >= observed.releaseToBrowserAudioMs,
    );
    assert.ok(observed.releaseToBrowserAudioMs > 0);
  }
  assert.deepEqual(summary, summarize(rows, fixtures));
  assert.equal(summary.correctActions, rows.length);
  assert.equal(summary.completedAudioTurns, rows.length);
  const p95 = rows
    .map(({ observed }) => observed.clipEndToBrowserAudioMs)
    .sort((a, b) => a - b)[Math.ceil(rows.length * 0.95) - 1];
  assert.equal(summary.clipEndToBrowserAudioMs.p95, p95);
});

test("a correct-looking card cannot hide incorrect model arguments or an early write", () => {
  const expectedCall = { name: "renameBoard", input: { label: "reception" } };
  const scenario = { id: "confirm-reception", expectedCall };
  const row = {
    before: { board: "Front desk" },
    calls: [expectedCall],
    observed: { board: "Front desk", card: expectedCall },
    after: {
      board: "reception",
      decision: "Board renamed to reception.",
      card: null,
    },
  };
  assert.equal(scoreAction(scenario, row), true);
  assert.equal(
    scoreAction(scenario, {
      ...row,
      calls: [{ name: "renameBoard", input: { label: "Reception" } }],
    }),
    false,
  );
  assert.equal(
    scoreAction(scenario, {
      ...row,
      observed: { ...row.observed, board: "reception" },
    }),
    false,
  );
});

test("the published S17 browser trial records twenty scored turns and recalculates its stages", () => {
  const report = JSON.parse(readFileSync(new URL("../../bench/results/voice-s17-rx-9070-xt.json", import.meta.url), "utf8"));
  assert.equal(report.runtime.gpu, "AMD Radeon RX 9070 XT");
  assert.equal(report.rows.length, 20);
  assert.deepEqual(report.summary, summarize(report.rows, report.protocol.fixtures));
  assert.equal(report.summary.correctActions, 20);
  assert.equal(report.summary.completedAudioTurns, 20);
});

test("the KittenTTS browser trial preserves the S17 scenarios and scores", () => {
  const report = JSON.parse(readFileSync(new URL("../../bench/results/voice-s17-kitten-rx-9070-xt.json", import.meta.url), "utf8"));
  const baseline = JSON.parse(readFileSync(new URL("../../bench/results/voice-s17-rx-9070-xt.json", import.meta.url), "utf8"));
  const { runtime, rows, protocol, summary } = report;
  assert.equal(runtime.gpu, baseline.runtime.gpu);
  assert.equal(runtime.replyTts.model, "kitten-nano-en-v0_8-fp32");
  assert.equal(protocol.mode, baseline.protocol.mode);
  assert.deepEqual(rows.map(({ round, fixture }) => [round, fixture]), baseline.rows.map(({ round, fixture }) => [round, fixture]));
  assert.deepEqual(summary, summarize(rows, protocol.fixtures));
  assert.equal(summary.correctActions, 20);
  assert.equal(summary.completedAudioTurns, 20);
});

test("the compact board browser trial passes S17 with the pinned model and original scenarios", () => {
  const report = JSON.parse(readFileSync(new URL("../../bench/results/voice-s17-compact-rx-9070-xt.json", import.meta.url), "utf8"));
  const baseline = JSON.parse(readFileSync(new URL("../../bench/results/voice-s17-rx-9070-xt.json", import.meta.url), "utf8"));
  const assets = JSON.parse(readFileSync(new URL("../../bench/windows-assets.json", import.meta.url), "utf8"));
  const { runtime, rows, protocol, summary } = report;
  assert.equal(runtime.gpu, baseline.runtime.gpu);
  assert.equal(runtime.modelSha256, assets.find(({ file }) => file === "qwen.gguf").sha256);
  assert.equal(protocol.mode, baseline.protocol.mode);
  assert.deepEqual(rows.map(({ round, fixture }) => [round, fixture]), baseline.rows.map(({ round, fixture }) => [round, fixture]));
  assert.deepEqual(summary, summarize(rows, protocol.fixtures));
  assert.equal(passesStreamingGate(summary), true);
});
