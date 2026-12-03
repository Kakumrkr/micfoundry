import { createHash } from "node:crypto";
import { resolve } from "node:path";
import { isDeepStrictEqual } from "node:util";
import { createKokoro } from "../../packages/agent-core/demo/local-speech.mjs";

const cache = resolve(".notes/bench");

export async function createClips(fixtures, { lexicon = resolve(cache, "lexicon-en-us.txt") } = {}) {
  const tts = createKokoro({ lexicon });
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

export function summarize(rows, fixtures, score = scoreAction) {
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
      score(expected.get(row.fixture), row),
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
