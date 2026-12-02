import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { localModel } from "../../agent-core/dist/index.js";
import { createVoiceReply } from "../../agent-core/dist/voice-turn.js";
import { createSalonHost, openSalonData } from "../dist/index.js";
import recording from "./streaming-replies.json" with { type: "json" };

const policy = { trainsOnData: false, retainsData: false };

function fixture(t) {
  const journalDirectory = mkdtempSync(join(tmpdir(), "salon-streaming-"));
  const data = openSalonData();
  const host = createSalonHost({ data, journalDirectory, signedIn: { tenantId: "maple", staffId: "s1" } });
  t.after(() => {
    data.close();
    rmSync(journalDirectory, { recursive: true, force: true });
  });
  return { host, data };
}

for (const interrupt of [false, true]) {
  test(`voice chunks arrive before the model finishes${interrupt ? " and stop on interruption" : ""}`, { timeout: 3000 }, async (t) => {
    const { host, data } = fixture(t);
    const controller = new AbortController();
    const events = [];
    const stages = [];
    const spoken = [];
    const stream = new TransformStream();
    const writer = stream.writable.getWriter();
    const encode = new TextEncoder();
    const write = (value) => writer.write(encode.encode(`data: ${value}\n\n`));
    const delta = (content, finish_reason) => write(JSON.stringify({ choices: [{ index: 0, delta: { content }, finish_reason }] }));
    const reply = createVoiceReply({
      tools: host.tools,
      send(command) {
        return host.handle(new Request("https://salon.invalid/actions", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify(command),
        }));
      },
      model: localModel({
        endpoint: "http://127.0.0.1:8080/v1/chat/completions",
        model: "recording", policy,
        async transport(request) {
          request.signal.addEventListener("abort", () => void writer.abort().catch(() => {}), { once: true });
          return new Response(stream.readable, { headers: { "content-type": "text/event-stream" } });
        },
      }),
      speech: {
        policy,
        async transcribe() { return "Can someone help?"; },
        async *synthesize(text, signal) {
          spoken.push(text);
          yield Int16Array.of(1);
          signal.throwIfAborted();
          yield Int16Array.of(2);
        },
      },
    });
    const audio = reply(Int16Array.of(300), {
      id: "stream", screen: {}, signal: controller.signal,
      mark(stage) { stages.push(stage); },
      async emit(event) { events.push(event); },
      invokeUi: assert.fail,
    })[Symbol.asyncIterator]();
    const first = audio.next();
    for (const part of recording.deltas.slice(0, 4)) await delta(part);
    assert.deepEqual((await first).value, Int16Array.of(1));
    assert.deepEqual(spoken, recording.clauses.slice(0, 1));
    assert.equal(stages.includes("llm-complete"), false);
    if (interrupt) {
      controller.abort();
      await assert.rejects(audio.next(), { name: "AbortError" });
      assert.deepEqual(spoken, recording.clauses.slice(0, 1));
      assert.equal(events.some((event) => event.role === "assistant"), false);
    } else {
      assert.deepEqual((await audio.next()).value, Int16Array.of(2));
      for (const part of recording.deltas.slice(4)) await delta(part);
      await delta(null, "stop");
      await write("[DONE]");
      await writer.close();
      assert.deepEqual(await Array.fromAsync(audio), [Int16Array.of(1), Int16Array.of(2)]);
      assert.deepEqual(spoken, recording.clauses);
      assert.equal(events.find((event) => event.role === "assistant").text, recording.answer);
      assert.equal(stages.filter((stage) => stage === "tts-first-audio").length, 1);
    }
    assert.equal(data.appointment("maple", "a05").startsAt, "2026-12-07T20:00:00.000Z");
  });
}
