import assert from "node:assert/strict";
import { test } from "node:test";
import { deepgramSpeech } from "../demo/cloud-speech.mjs";

for (const abort of [false, true]) {
  test(`Deepgram streams gated PCM over an opted-out socket${abort ? " and closes on abort" : ""}`, async () => {
    const controller = new AbortController();
    const sent = [];
    let socket;
    class SpeechProvider extends EventTarget {
      constructor(url, { headers }) {
        super();
        const endpoint = new URL(url);
        assert.equal(endpoint.origin, "wss://api.deepgram.com");
        assert.equal(endpoint.pathname, "/v1/listen");
        assert.equal(endpoint.searchParams.get("mip_opt_out"), "true");
        assert.equal(endpoint.searchParams.get("sample_rate"), "16000");
        assert.equal(endpoint.searchParams.get("encoding"), "linear16");
        assert.equal(new Headers(headers).get("authorization"), "Token test-key");
        socket = this;
      }
      send(data) { sent.push(data); }
      close() { this.closed = true; }
      message(value) {
        this.dispatchEvent(new MessageEvent("message", { data: JSON.stringify(value) }));
      }
    }
    const speech = deepgramSpeech({ apiKey: "test-key", Socket: SpeechProvider });
    const listen = speech.openTranscription(controller.signal);
    listen.push(Int16Array.of(-123));
    assert.equal(sent.length, 0);
    socket.dispatchEvent(new Event("open"));
    assert.equal(Buffer.from(sent[0]).readInt16LE(), -123);
    listen.push(Int16Array.of(456));
    assert.equal(Buffer.from(sent[1]).readInt16LE(), 456);
    const result = listen.finish();
    assert.deepEqual(JSON.parse(sent[2]), { type: "CloseStream" });
    if (abort) {
      controller.abort();
      await assert.rejects(result, { name: "AbortError" });
    } else {
      const words = (transcript, is_final) => ({ type: "Results", is_final, channel: { alternatives: [{ transcript }] } });
      socket.message(words("interim", false));
      socket.message(words("one", true));
      socket.message(words("two", true));
      socket.message({ type: "Metadata" });
      assert.equal(await result, "one two");
    }
    assert.equal(socket.closed, true);
  });
}
