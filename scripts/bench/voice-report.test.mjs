import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { scoreAction, summarize } from "./voice.mjs";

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
