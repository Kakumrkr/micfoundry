import assert from "node:assert/strict";
import { test } from "node:test";
import { createVoiceClient } from "../dist/client.js";
import * as replay from "../dist/replay.js";

test("recorded packets and audio play in order using the new turn ID", async () => {
  const audio = [];
  const client = createVoiceClient({
    transport: replay.createReplayTransport([
      { request: { type: "ready", id: "recorded-ready" }, frames: [
        { atMs: 0, packet: { type: "receipt", id: "recorded-ready", status: "ready" } },
      ] },
      { request: { type: "typed", id: "recorded-turn", text: "Open the diary", screen: {} }, frames: [
        { atMs: 5, packet: { type: "caption", turn: "recorded-turn", role: "assistant", text: "The diary is open." } },
        { atMs: 10, audio: "reply.wav" },
        { atMs: 20, packet: { type: "receipt", id: "recorded-turn", status: "done" } },
      ] },
    ], { playAudio(source) { audio.push(source); } }),
  });
  const seen = [];
  client.subscribe(() => seen.push(client.getSnapshot()));
  await client.connect();
  await client.submitText("Open the diary");
  assert.ok(seen.some((state) => state.phase === "thinking" && state.assistantCaption === "The diary is open."));
  assert.equal(client.getSnapshot().phase, "ready");
  assert.deepEqual(audio, ["reply.wav"]);
  client.disconnect();
});

test("disconnect cancels pending replay frames and audio", async () => {
  const received = [];
  const controller = new AbortController();
  const { encodePacket } = await import("../dist/protocol.js");
  const link = await replay.createReplayTransport([
    { request: { type: "ready", id: "old" }, frames: [
      { atMs: 30, packet: { type: "receipt", id: "old", status: "ready" } },
      { atMs: 50, audio: "reply.wav" },
    ] },
  ], { playAudio(source) { received.push(source); } }).open({
    signal: controller.signal,
    receive: (bytes) => received.push(bytes),
    disconnected() {},
  });
  const running = link.send(encodePacket({ type: "ready", id: "new" }));
  controller.abort();
  await assert.rejects(running, { name: "AbortError" });
  assert.deepEqual(received, []);
});
