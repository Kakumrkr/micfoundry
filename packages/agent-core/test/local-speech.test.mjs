import assert from "node:assert/strict";
import { test } from "node:test";
import { trimSpeechLeadIn } from "../demo/local-speech.mjs";

test("local speech preserves a short lead-in before the detected onset", () => {
  const samples = new Float32Array(3_000).fill(0.0001);
  samples[2_100] = 0.0005;
  samples[2_160] = 0.02;
  const trimmed = trimSpeechLeadIn(samples);
  assert.deepEqual(trimmed, samples.subarray(1_560));
  assert.equal(trimmed[540], samples[2_100]);
});

test("local speech preserves early and very quiet audio", () => {
  const quiet = new Float32Array(3_000).fill(0.0001);
  assert.deepEqual(trimSpeechLeadIn(quiet), quiet);
  const early = quiet.slice();
  early[100] = 0.03;
  assert.deepEqual(trimSpeechLeadIn(early), early);
});
