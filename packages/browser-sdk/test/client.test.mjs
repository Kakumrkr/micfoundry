import assert from "node:assert/strict";
import { test } from "node:test";
import { createVoiceClient } from "@voice-toolkit/browser-sdk";
import {
  encodePacket,
  readBrowserPacket,
  readWorkerPacket,
} from "@voice-toolkit/browser-sdk/protocol";

function fixture(options = {}) {
  let handlers;
  const packets = [];
  const microphone = [];
  const transport = {
    async open(connection) {
      handlers = connection;
      return {
        microphone: (enabled) => microphone.push(enabled),
        async send(bytes) {
          const packet = readBrowserPacket(bytes);
          assert.ok(packet);
          packets.push(packet);
          if (packet.type === "ready") reply(packet, "ready");
        },
      };
    },
  };
  const client = createVoiceClient({ transport, ...options });
  function deliver(packet) {
    handlers.receive(encodePacket(packet));
  }
  function reply(packet, status) {
    deliver({ type: "receipt", id: packet.id, status });
  }
  async function start() {
    const opening = client.start();
    const packet = packets.at(-1);
    assert.equal(packet.type, "start");
    reply(packet, "recording");
    await opening;
    return packet.id;
  }
  return {
    client,
    packets,
    microphone,
    deliver,
    reply,
    start,
    disconnect() {
      handlers.disconnected();
    },
  };
}

test("a typed turn carries screen context and receives captions without enabling the microphone", async () => {
  const { client, packets, microphone, deliver, reply } = fixture({ getScreenContext: () => ({ view: "Friday" }) });
  await client.connect();
  assert.equal(packets.at(-1).type, "ready");
  const finished = client.submitText("  Sharma  ");
  const packet = packets.at(-1);
  assert.deepEqual(packet, { type: "typed", id: packet.id, text: "Sharma", screen: { view: "Friday" } });
  assert.equal(client.getSnapshot().phase, "thinking");
  deliver({ type: "caption", turn: packet.id, role: "assistant", text: "Which appointment?" });
  reply(packet, "done");
  await finished;
  assert.equal(client.getSnapshot().assistantCaption, "Which appointment?");
  assert.equal(client.getSnapshot().phase, "ready");
  assert.deepEqual(microphone, []);
});

test("worker idle notice mutes the microphone for the current hands-free mode", async () => {
  const { client, packets, microphone, deliver, reply } = fixture();
  await client.connect();
  const enabling = client.setHandsFree(true);
  const mode = packets.at(-1);
  reply(mode, "ready");
  await enabling;
  deliver({ type: "hands-free-idle", id: "old-mode" });
  assert.deepEqual(microphone, [true]);
  deliver({ type: "hands-free-idle", id: mode.id });
  assert.deepEqual(microphone, [true, false]);
  assert.equal(client.getSnapshot().phase, "ready");
  assert.equal(client.getSnapshot().handsFree, false);
  assert.equal(client.getSnapshot().status, "Microphone muted after inactivity");
});

test("an idle microphone can mute during a typed request without ending the request", async (t) => {
  const { client, packets, deliver, reply } = fixture();
  t.after(() => client.disconnect());
  await client.connect();
  const enabling = client.setHandsFree(true);
  const mode = packets.at(-1);
  reply(mode, "ready");
  await enabling;
  const finished = client.submitText("Hello");
  const typed = packets.at(-1);
  deliver({ type: "hands-free-idle", id: mode.id });
  assert.equal(client.getSnapshot().handsFree, false);
  assert.equal(client.getSnapshot().phase, "thinking");
  deliver({ type: "caption", role: "assistant", text: "Hello there", turn: typed.id });
  reply(typed, "done");
  await finished;
  assert.equal(client.getSnapshot().assistantCaption, "Hello there");
});

test("hands-free turns take fresh screen context and abort stale UI handlers", async () => {
  let view = "Today";
  let actionSignal;
  const { client, packets, microphone, deliver, reply } = fixture({
    getScreenContext: () => ({ view }),
    uiActions: new Map([
      [
        "showView",
        (_input, signal) => {
          actionSignal = signal;
          return new Promise((resolve) =>
            signal.addEventListener("abort", () => resolve(null), {
              once: true,
            }),
          );
        },
      ],
    ]),
  });
  await client.connect();
  const enabling = client.setHandsFree(true);
  assert.equal(packets.at(-1).type, "mode");
  assert.deepEqual(microphone, []);
  reply(packets.at(-1), "ready");
  await enabling;
  assert.deepEqual(microphone, [true]);
  await client.start();
  assert.equal(packets.at(-1).type, "mode");
  deliver({ type: "speech-start", turn: "one" });
  assert.deepEqual(packets.at(-1).screen, { view: "Today" });
  deliver({ type: "speech-end", turn: "one" });
  assert.equal(client.getSnapshot().phase, "thinking");
  deliver({
    type: "ui-call",
    turn: "one",
    id: "ui",
    name: "showView",
    input: {},
  });
  view = "Tomorrow";
  deliver({ type: "speech-start", turn: "two" });
  assert.equal(actionSignal.aborted, true);
  assert.equal(packets.at(-1).turn, "two");
  assert.deepEqual(packets.at(-1).screen, { view: "Tomorrow" });
  deliver({ type: "turn-end", turn: "one", status: "interrupted" });
  assert.equal(client.getSnapshot().phase, "listening");
  deliver({ type: "speech-end", turn: "two" });
  deliver({
    type: "caption",
    turn: "one",
    role: "assistant",
    text: "Old reply",
  });
  assert.equal(client.getSnapshot().assistantCaption, undefined);
  deliver({ type: "caption", turn: "two", role: "user", text: "New request" });
  assert.equal(client.getSnapshot().userCaption, "New request");
  const disabling = client.setHandsFree(false);
  assert.deepEqual(microphone, [true, false]);
  reply(packets.at(-1), "ready");
  await disabling;
  deliver({ type: "speech-start", turn: "three" });
  assert.equal(client.getSnapshot().phase, "ready");
  assert.equal(
    packets.some((packet) => packet.type === "ui-result"),
    false,
  );
  client.disconnect();
});

test("a new hands-free confirmation can arrive during an earlier decision", async () => {
  let finishDecision;
  const { client, packets, deliver, reply } = fixture({
    decide: () =>
      new Promise((resolve) => {
        finishDecision = resolve;
      }),
  });
  await client.connect();
  const enabling = client.setHandsFree(true);
  reply(packets.at(-1), "ready");
  await enabling;
  function confirm(turn, label) {
    deliver({ type: "speech-start", turn });
    deliver({ type: "speech-end", turn });
    deliver({
      type: "confirmation",
      turn,
      confirmation: {
        action: "renameBoard",
        request: turn,
        proposal: label,
        input: { label },
      },
    });
    return client.getSnapshot().confirmation;
  }
  const first = confirm("first", "Reception");
  const deciding = client.decide(first, "yes");
  const second = confirm("second", "Office");
  assert.equal(second.input.label, "Office");
  assert.equal(client.getSnapshot().deciding, true);
  finishDecision();
  await deciding;
  assert.equal(client.getSnapshot().confirmation, second);
  assert.equal(client.getSnapshot().deciding, false);
  client.disconnect();
});

test("captures the screen per turn and releases before microphone start", async () => {
  let view = "Today";
  const { client, packets, microphone, reply } = fixture({
    getScreenContext: () => ({ view }),
  });
  await client.connect();
  const entering = client.start();
  const first = packets.at(-1);
  view = "Tomorrow";
  await client.finish();
  reply(first, "recording");
  await Promise.resolve();
  await Promise.resolve();
  const finish = packets.at(-1);
  assert.equal(finish.type, "finish");
  assert.equal(finish.turn, first.id);
  assert.notEqual(finish.id, first.id);
  assert.deepEqual(first.screen, { view: "Today" });
  reply(first, "recording"); // A duplicate start receipt cannot complete finish.
  assert.equal(client.getSnapshot().phase, "thinking");
  reply(finish, "silence");
  await entering;
  assert.deepEqual(microphone, [false]);
  const listening = client.start();
  const second = packets.at(-1);
  assert.deepEqual(second.screen, { view: "Tomorrow" });
  reply(second, "recording");
  await listening;
  assert.deepEqual(microphone, [false, true]);
  client.disconnect();
});

test("returns one UI result and ignores stale captions and duplicate calls", async () => {
  const calls = [];
  const { client, packets, deliver, reply, start, disconnect } = fixture({
    uiActions: new Map([
      [
        "showView",
        (input, signal) => {
          calls.push({ input, signal });
          return { displayed: input.view };
        },
      ],
    ]),
  });
  await client.connect();
  const turn = await start();
  const finishing = client.finish();
  const finish = packets.at(-1);
  deliver({ type: "caption", turn: "earlier", role: "user", text: "stale" });
  assert.equal(client.getSnapshot().userCaption, undefined);
  deliver({ type: "caption", turn, role: "user", text: "Show tomorrow" });
  assert.equal(client.getSnapshot().userCaption, "Show tomorrow");
  const query = {
    type: "ui-call",
    turn,
    id: "ui-1",
    name: "showView",
    input: { view: "Tomorrow" },
  };
  deliver(query);
  deliver(query);
  await Promise.resolve();
  assert.equal(calls.length, 1);
  assert.deepEqual(packets.at(-1), {
    type: "ui-result",
    turn,
    id: "ui-1",
    result: { ok: true, value: { displayed: "Tomorrow" } },
  });
  deliver({ ...query, name: "deleteBoard", id: "ui-2" });
  assert.deepEqual(packets.at(-1).result, { ok: false });
  deliver({
    type: "caption",
    turn,
    role: "assistant",
    text: "Showing Tomorrow.",
  });
  reply(finish, "done");
  await finishing;
  assert.equal(calls[0].signal.aborted, true);
  assert.equal(client.getSnapshot().assistantCaption, "Showing Tomorrow.");
  disconnect();
  deliver({ type: "caption", turn, role: "assistant", text: "Late" });
  assert.deepEqual(client.getSnapshot(), {
    phase: "disconnected",
    status: "Disconnected. Connect to try again.",
  });
});

test("confirmation pins the displayed revision and survives a retry", async () => {
  const decisions = [];
  const firstDecision = Promise.withResolvers();
  const { client, packets, deliver, reply, start } = fixture({
    async decide(card, decision) {
      decisions.push([card.request, card.proposal, decision]);
      if (decisions.length === 1) await firstDecision.promise;
    },
  });
  await client.connect();
  const turn = await start();
  const finishing = client.finish();
  const finish = packets.at(-1);
  const base = { request: "request", action: "renameBoard" };
  deliver({
    type: "confirmation",
    turn,
    confirmation: {
      ...base,
      proposal: "v1",
      input: { label: "Lobby" },
    },
  });
  const stale = client.getSnapshot().confirmation;
  deliver({
    type: "confirmation",
    turn,
    confirmation: {
      ...base,
      proposal: "v2",
      input: { label: "Reception", nested: { count: 1 } },
    },
  });
  reply(finish, "done");
  await finishing;
  const current = client.getSnapshot().confirmation;
  assert.throws(() => {
    current.input.nested.count = 2;
  }, TypeError);
  await client.decide(stale, "yes");
  assert.equal(decisions.length, 0);
  const pending = client.decide(current, "yes");
  await client.decide(current, "yes");
  assert.deepEqual(decisions, [["request", "v2", "yes"]]);
  firstDecision.reject(new Error("Reply lost"));
  await pending;
  assert.equal(client.getSnapshot().confirmation, current);
  assert.match(client.getSnapshot().decisionError, /Try this card again/);
  await client.decide(current, "yes");
  assert.deepEqual(decisions, [
    ["request", "v2", "yes"],
    ["request", "v2", "yes"],
  ]);
  assert.equal(client.getSnapshot().confirmation, undefined);
  client.disconnect();
});

test("wire decoders reject oversized and malformed payloads", () => {
  const bytes = (text) => new TextEncoder().encode(text);
  assert.equal(readWorkerPacket(bytes("not json")), undefined);
  assert.equal(
    readWorkerPacket(bytes('{"type":"receipt","id":"one","status":"yes"}')),
    undefined,
  );
  assert.equal(
    readBrowserPacket(bytes('{"type":"start","id":"one","screen":[]}')),
    undefined,
  );
  assert.equal(
    readBrowserPacket(
      bytes('{"type":"start","id":"one","screen":{"n":1e400}}'),
    ),
    undefined,
  );
  assert.throws(
    () =>
      encodePacket({
        type: "start",
        id: "one",
        screen: { note: "x".repeat(13_000) },
      }),
    /size limit/,
  );
  assert.equal(readBrowserPacket(new Uint8Array(13_000)), undefined);
});
