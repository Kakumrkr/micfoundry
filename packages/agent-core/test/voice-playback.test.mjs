import assert from "node:assert/strict";
import { test } from "node:test";
import { setTimeout as delay } from "node:timers/promises";
import { dispose } from "@livekit/rtc-node";
import { createVoicePlayback } from "../dist/voice-playback.js";
import { newRecording } from "../dist/voice-recording.js";

test("playout stays pending for the last audio after a pause between chunks", async (t) => {
  const playback = createVoicePlayback();
  t.after(async () => {
    await playback.close();
    await dispose();
  });
  const recording = newRecording("streamed", false, false);
  let lastWrite;
  async function* speech() {
    yield new Int16Array(960).fill(100);
    await delay(250);
    yield new Int16Array(1920).fill(100);
    lastWrite = performance.now();
  }
  assert.equal(await playback.play(recording, speech(), "reply-first-audio"), true);
  assert.ok(performance.now() - lastWrite >= 40, "The last chunk must drain before a read-back can arm");
});
