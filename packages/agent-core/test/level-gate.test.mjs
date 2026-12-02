import assert from "node:assert/strict";
import { test } from "node:test";
import { createLevelGate } from "../dist/level-gate.js";

test("the hosted level gate sends bounded pre-roll and no idle or endpoint silence", () => {
  const gate = createLevelGate();
  const samples = (value) => new Int16Array(320).fill(value);
  for (let i = 1; i <= 100; i++) assert.equal(gate.accept(samples(i)), undefined);
  const event = gate.accept(samples(1000));
  assert.equal(event.started, true);
  assert.deepEqual(event.audio.map((frame) => frame[0]), [...Array.from({ length: 15 }, (_, i) => 86 + i), 1000]);
  assert.equal(gate.accept(samples(0)), undefined);
  assert.deepEqual(gate.accept(samples(1001)).audio.map((frame) => frame[0]), [0, 1001]);
  for (let i = 0; i < 19; i++) assert.equal(gate.accept(samples(0)), undefined);
  const end = gate.accept(samples(0));
  assert.equal(end.audio, undefined);
  assert.equal(end.ended.trailingMs, 400);
  gate.reset();
  assert.equal(gate.accept(samples(1000)).audio.length, 1);
});
