import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { scoreSalonTurn, summarizeSalonVoice } from "./salon-voice.mjs";

test("a salon benchmark write requires the exact host proposal, preview and decision outcome", () => {
  const row = {
    fixture: "move-confirmed",
    checks: { action: true, reply: true, pending: true, decision: true },
  };
  assert.equal(scoreSalonTurn(row), true);
  for (const check of Object.keys(row.checks))
    assert.equal(scoreSalonTurn({ ...row, checks: { ...row.checks, [check]: false } }), false);
});

test("published salon voice trials cover reads, ambiguity, a confirmed move and a decline", () => {
  const report = JSON.parse(readFileSync(
    new URL("../../bench/results/voice-salon-rx-9070-xt.json", import.meta.url), "utf8",
  ));
  assert.equal(report.runtime.gpu, "AMD Radeon RX 9070 XT");
  const assets = JSON.parse(readFileSync(new URL("../../bench/windows-assets.json", import.meta.url), "utf8"));
  assert.equal(report.runtime.modelSha256, assets.find(({ file }) => file === "qwen.gguf").sha256);
  const { rows, summary, protocol } = report;
  assert.equal(protocol.rounds, 5);
  for (let round = 1; round <= protocol.rounds; round++) {
    assert.deepEqual(rows.filter((row) => row.round === round).map(({ fixture }) => fixture),
      ["read", "which-priya", "move-confirmed", "cancel-declined"]);
  }
  assert.equal(rows.length, 20);
  assert.deepEqual(summary, summarizeSalonVoice(rows));
  assert.equal(summary.correctActions, 20);
  assert.equal(summary.completedAudioTurns, 20);
  assert.equal(summary.clipEndToBrowserAudioMs.count, 20);
  assert.ok(rows.every(({ observed }) => observed.clipEndToBrowserAudioMs >= observed.releaseToBrowserAudioMs));
});
