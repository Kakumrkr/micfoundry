import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

const metrics = [
  "sttFinalMs",
  "llmFirstTextMs",
  "llmCompleteMs",
  "ttsFirstAudioMs",
  "clipEndToAudioMs",
] as const;
type Metric = (typeof metrics)[number];
type Row = Record<Metric, number> & {
  engine: string;
  fixture: number;
  exactTranscript: boolean;
};

test("published local benchmark summaries match complete paired trials", () => {
  const report = JSON.parse(
    readFileSync(
      new URL("../../bench/results/rx-9070-xt.json", import.meta.url),
      "utf8",
    ),
  );
  const { rounds, fixtures } = report.protocol;
  const rows: Row[] = report.rows;
  assert.ok(rounds > 0 && fixtures.length > 0);
  assert.equal(rows.length, 2 * rounds * fixtures.length);
  for (const engine of ["nemotron", "whisper"]) {
    const trials = rows.filter((row) => row.engine === engine);
    for (let i = 0; i < fixtures.length; i++) {
      assert.equal(trials.filter((row) => row.fixture === i).length, rounds);
    }
    const summary = report.summary[engine];
    assert.equal(summary.count, trials.length);
    assert.equal(
      summary.exactTranscripts,
      trials.filter((row) => row.exactTranscript).length,
    );
    for (const row of trials) {
      assert.ok(row.llmFirstTextMs <= row.llmCompleteMs);
      // Three rounded stages can differ from the rounded wall clock by 0.2 ms.
      assert.ok(
        row.sttFinalMs + row.llmCompleteMs + row.ttsFirstAudioMs <=
          row.clipEndToAudioMs + 0.21,
      );
    }
    for (const metric of metrics) {
      const sorted = trials.map((row) => row[metric]).sort((a, b) => a - b);
      assert.ok(sorted.every((ms) => Number.isFinite(ms) && ms > 0));
      assert.equal(
        summary[metric].p50,
        sorted[Math.ceil(trials.length * 0.5) - 1],
      );
      assert.equal(
        summary[metric].p95,
        sorted[Math.ceil(trials.length * 0.95) - 1],
      );
    }
  }
});
