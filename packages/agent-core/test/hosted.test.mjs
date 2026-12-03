import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import { once } from "node:events";
import { test } from "node:test";
import { groqModel } from "@voice-toolkit/agent-core";
import { deepgramSpeech } from "../demo/cloud-speech.mjs";
import { hostedDemo, limitHostedTurns } from "../demo/hosted-http.mjs";

test("starting recognition reserves quota even if the user interrupts that turn", async () => {
  let opened = 0;
  const room = limitHostedTurns({
    limit: 2,
    openTranscription() {
      opened++;
      return { push() {}, async finish() { return "Hello"; } };
    },
    async *reply(_samples, turn) {
      if (turn.transcribe) await turn.transcribe();
      yield Int16Array.of(1);
    },
  });
  const interrupted = new AbortController();
  room.openTranscription(interrupted.signal);
  interrupted.abort();
  const listener = room.openTranscription(new AbortController().signal);
  assert.deepEqual(await Array.fromAsync(room.reply(new Int16Array(), { transcribe: listener.finish })), [Int16Array.of(1)]);
  const blocked = room.openTranscription(new AbortController().signal);
  await assert.rejects(blocked.finish(), /Demo turn limit reached/);
  assert.throws(() => room.reply(new Int16Array(), { text: "Hello" }), /Demo turn limit reached/);
  assert.equal(opened, 2);
});

test("hosted joins isolate rooms and trusted board decisions", async (t) => {
  const origin = "https://board.example";
  const invite = "private-invitation";
  const workerSessions = [];
  const apiSecret = "test-livekit-secret";
  const demo = hostedDemo({
    base: origin,
    url: "wss://media.example",
    key: "api-key",
    secret: apiSecret,
    invite,
    connect(options) {
      const closed = Promise.withResolvers();
      workerSessions.push({ ...options, closed: closed.promise });
      return closed.resolve;
    },
  });
  demo.server.listen(0, "127.0.0.1");
  t.after(() => demo.close());
  await once(demo.server, "listening");
  const base = `http://127.0.0.1:${demo.server.address().port}`;
  const post = (path, access, data, requestOrigin = origin) =>
    fetch(`${base}/${path}`, {
      method: "POST",
      headers: {
        origin: requestOrigin,
        authorization: `Bearer ${access}`,
        "content-type": "application/json",
      },
      body: JSON.stringify(data),
    });
  assert.equal((await fetch(`${base}/health`)).status, 200);
  assert.equal((await fetch(`${base}/sdk/index.js`)).status, 200);
  assert.equal((await fetch(`${base}/sdk/replay.js`)).status, 200);
  assert.equal((await post("join", "wrong-invite")).status, 403);
  assert.equal(
    (await post("join", invite, undefined, "https://elsewhere.example")).status,
    403,
  );
  assert.equal(workerSessions.length, 0);

  const first = await (await post("join", invite)).json();
  const second = await (await post("join", invite)).json();
  const busy = await post("join", invite);
  assert.equal(busy.status, 503);
  assert.equal(busy.headers.get("retry-after"), "60");
  assert.notEqual(first.access, second.access);
  assert.notEqual(first.access, invite);
  assert.equal(first.label, "Front desk");
  const claims = (token) => {
    const [header, payload, signature] = token.split(".");
    assert.equal(
      signature,
      createHmac("sha256", apiSecret)
        .update(`${header}.${payload}`)
        .digest("base64url"),
    );
    return JSON.parse(Buffer.from(payload, "base64url"));
  };
  const listener = claims(first.token);
  assert.equal(listener.sub, "listener");
  assert.deepEqual(listener.video.canPublishSources, ["microphone"]);
  assert.equal(listener.video.room, claims(workerSessions[0].token).video.room);
  assert.notEqual(listener.video.room, claims(second.token).video.room);

  const host = workerSessions[0].host;
  const proposal = await (
    await host.send({
      operation: "propose",
      request: "rename",
      action: "renameBoard",
      input: { label: "Reception" },
    })
  ).json();
  assert.equal(proposal.readBack, 'Rename the board to "Reception"?');
  const decision = {
    operation: "decide",
    request: "rename",
    proposal: proposal.proposal,
    decision: "yes",
  };
  assert.equal((await host.send(decision)).status, 403);
  assert.equal((await post("decision", invite, decision)).status, 403);
  assert.equal((await post("decision", second.access, decision)).status, 404);
  assert.equal(
    (await post("decision", first.access, { ...decision, proposal: "stale" }))
      .status,
    409,
  );
  assert.equal(host.label, "Front desk");
  const result = await (await post("decision", first.access, decision)).json();
  assert.equal(result.status, "done");
  assert.equal(host.label, "Reception");
  assert.equal(workerSessions[1].host.label, "Front desk");
  assert.deepEqual(
    await (await post("decision", first.access, decision)).json(),
    result,
  );
  workerSessions[0].onSessionEnd();
  await workerSessions[0].closed;
  assert.equal((await post("decision", first.access, decision)).status, 403);
  assert.equal((await post("join", invite)).status, 200);
});

test("cloud speech opts out of model improvement and returns audio before the response ends", async () => {
  const signal = new AbortController().signal;
  let calls = 0;
  let sendAudio;
  const speech = deepgramSpeech({
    apiKey: "test-key",
    async transport(request) {
      calls++;
      const url = new URL(request.url);
      assert.equal(url.origin, "https://api.deepgram.com");
      assert.equal(url.searchParams.get("mip_opt_out"), "true");
      assert.equal(request.headers.get("authorization"), "Token test-key");
      assert.equal(url.pathname, "/v1/speak");
      assert.equal(url.searchParams.get("sample_rate"), "24000");
      assert.deepEqual(await request.json(), { text: "test" });
      return new Response(new ReadableStream({ start(controller) {
        sendAudio = controller;
        controller.enqueue(Uint8Array.of(42, 0, 255));
      } }), {
        headers: { "content-type": "audio/l16" },
      });
    },
  });
  const audio = speech.synthesize("test", signal)[Symbol.asyncIterator]();
  assert.deepEqual((await audio.next()).value, Int16Array.of(42));
  sendAudio.enqueue(Uint8Array.of(255));
  sendAudio.close();
  assert.deepEqual(await Array.fromAsync(audio), [Int16Array.of(-1)]);
  assert.equal(calls, 1);
  const throttled = deepgramSpeech({
    apiKey: "test-key",
    transport: async () => new Response("limit", { status: 429 }),
  });
  await assert.rejects(
    Array.fromAsync(throttled.synthesize("test", signal)),
    /HTTP 429/,
  );
});

test("Groq chat is bound to the no-retention deployment setting and fixed endpoint", async () => {
  assert.throws(
    () => groqModel({ apiKey: "test-key", zeroDataRetention: false }),
    /Zero Data Retention/,
  );
  const model = groqModel({
    apiKey: "test-key",
    zeroDataRetention: true,
    async transport(request) {
      assert.equal(
        request.url,
        "https://api.groq.com/openai/v1/chat/completions",
      );
      assert.equal(request.redirect, "error");
      assert.equal(request.headers.get("authorization"), "Bearer test-key");
      const body = await request.json();
      assert.equal(body.model, "openai/gpt-oss-20b");
      assert.equal(body.parallel_tool_calls, false);
      assert.equal(body.include_reasoning, false);
      return Response.json({
        choices: [
          {
            finish_reason: "stop",
            message: { role: "assistant", content: "Ready." },
          },
        ],
      });
    },
  });
  assert.deepEqual(model.policy, { trainsOnData: false, retainsData: false });
  assert.deepEqual(
    await model.complete([{ role: "user", content: "Ready?" }], []),
    { text: "Ready." },
  );
});
