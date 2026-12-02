import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { createConversation, localModel } from "../../agent-core/dist/index.js";
import { createVoiceReply } from "../../agent-core/dist/voice-turn.js";
import { createVoiceClient } from "../../browser-sdk/dist/index.js";
import { encodePacket, readBrowserPacket } from "../../browser-sdk/dist/protocol.js";
import { createSalonHost, openSalonData } from "../dist/index.js";
import recording from "./decision-replies.json" with { type: "json" };

const policy = { trainsOnData: false, retainsData: false };
const THREE = "2026-12-07T20:00:00.000Z";
const FOUR = "2026-12-07T21:00:00.000Z";

function page(t, spokenDecisions = true) {
  const journalDirectory = mkdtempSync(join(tmpdir(), "salon-decisions-"));
  const data = openSalonData();
  t.after(() => {
    data.close();
    rmSync(journalDirectory, { recursive: true, force: true });
  });
  const host = createSalonHost({
    data,
    journalDirectory,
    signedIn: { tenantId: "maple", staffId: "s1" },
    spokenDecisions,
  });
  function sendTo(target, command, trusted = false) {
    const handle = trusted ? target.handleUser : target.handle;
    return handle(new Request("https://salon.invalid/actions", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(command),
    }));
  }
  const request = (command, trusted) => sendTo(host, command, trusted);
  const conversation = createConversation({ budgetTokens: 6_000 });
  const trustedCalls = [];
  const workerCalls = [];
  const events = [];
  let receive;
  let visible = true;
  let transcript;
  let modelReplies;
  let modelCalls = 0;
  const decisions = [];
  function deliver(packet) {
    receive(encodePacket(packet));
  }
  const client = createVoiceClient({
    spokenDecisions,
    isConfirmationVisible: (card) => visible && card === client.getSnapshot().confirmation,
    async decide(card, decision, _signal, source) {
      const command = {
        operation: card.operation ?? "decide",
        request: card.request,
        proposal: card.proposal,
        decision,
        source,
      };
      trustedCalls.push(command);
      const result = request(command, true);
      decisions.push(result);
      assert.ok((await result).ok);
    },
    transport: {
      async open(connection) {
        receive = connection.receive;
        return {
          microphone() {},
          async send(bytes) {
            const packet = readBrowserPacket(bytes);
            if (packet.type === "ready" || packet.type === "mode")
              deliver({ type: "receipt", id: packet.id, status: "ready" });
          },
        };
      },
    },
  });
  const reply = createVoiceReply({
    spokenDecisions,
    tools: host.tools,
    async send(command) {
      assert.ok(!["decide", "undo"].includes(command.operation));
      workerCalls.push(command);
      return request(command);
    },
    model: localModel({
      endpoint: "http://127.0.0.1:8080/v1/chat/completions",
      model: "recording",
      policy,
      async transport() {
        const next = modelReplies.shift();
        modelCalls++;
        assert.ok(next, "Unexpected model request");
        return Response.json({
          choices: [{
            finish_reason: next.call ? "tool_calls" : "stop",
            message: {
              role: "assistant",
              ...(next.call ? { tool_calls: [{
                type: "function",
                id: `call-${modelCalls}`,
                function: { name: next.call, arguments: JSON.stringify(next.input) },
              }] } : { content: next.text }),
            },
          }],
        });
      },
    }),
    speech: {
      policy,
      async transcribe() {
        return transcript;
      },
      async *synthesize() {
        yield Int16Array.of(300);
      },
    },
  });
  let id = 0;
  return {
    client, request, trustedCalls, workerCalls, events, deliver,
    async connect() {
      await client.connect();
      await client.setHandsFree(true);
    },
    showCard(show) {
      visible = show;
    },
    appointment: () => data.appointment("maple", "a05"),
    freeTheLaterSlot() {
      const { id, version } = data.appointment("maple", "a06");
      data.setStatus("maple", id, version, "cancelled");
    },
    historyFor(tenantId, staffId) {
      const other = createSalonHost({ data, journalDirectory, signedIn: { tenantId, staffId } });
      return sendTo(other, { operation: "history" }).then((response) => response.json());
    },
    async turn(utterance, { interrupt = false, inject } = {}) {
      const turn = `speech-${++id}`;
      const next = recording[utterance];
      transcript = next?.utterance ?? utterance;
      modelReplies = next ? [next.model].flat() : [];
      const controller = new AbortController();
      const playback = [];
      const start = events.length;
      deliver({ type: "speech-start", turn });
      deliver({ type: "speech-end", turn });
      await Array.fromAsync(reply(Int16Array.of(300), {
        id: turn,
        screen: {},
        conversation,
        signal: controller.signal,
        onReadBackPlayed: (callback) => playback.push(callback),
        async emit(event) {
          events.push(event);
          deliver({ ...event, turn });
        },
        invokeUi: assert.fail,
      }));
      inject?.(turn);
      if (interrupt) controller.abort();
      for (const played of playback) played();
      deliver({ type: "turn-end", turn, status: interrupt ? "interrupted" : "done" });
      await Promise.all(decisions);
      assert.equal(modelReplies.length, 0);
      return {
        card: client.getSnapshot().confirmation,
        answer: events.slice(start).find((e) => e.type === "caption" && e.role === "assistant")?.text,
      };
    },
  };
}

test("a spoken yes executes the displayed revision once across repeats and retries", async (t) => {
  const salon = page(t);
  await salon.connect();
  const { card } = await salon.turn("move");
  assert.equal(salon.appointment().startsAt, THREE);
  await salon.turn("Yes.");
  await salon.turn("Yes.");
  assert.equal(salon.appointment().startsAt, FOUR);
  assert.equal(salon.trustedCalls.length, 1);
  const [yes] = salon.trustedCalls;
  assert.equal(yes.source, "voice");
  assert.equal((await salon.request(yes)).status, 403);
  assert.equal((await salon.request(yes, true)).status, 200);
  assert.equal(salon.appointment().version, card.input.version + 1);
  const audit = await (await salon.request({ operation: "audit", request: card.request })).json();
  assert.deepEqual(audit.filter(({ event }) => event === "confirmed").map(({ source }) => source), ["voice"]);
  assert.equal(audit.filter(({ event }) => event === "execute.done").length, 1);
});

test("yes with 4:30 revises the same request and needs a new yes", async (t) => {
  const salon = page(t);
  salon.freeTheLaterSlot();
  await salon.connect();
  const { card: original } = await salon.turn("move");
  const { card: revised } = await salon.turn("revise");
  assert.equal(revised.request, original.request);
  assert.notEqual(revised.proposal, original.proposal);
  assert.equal(revised.input.startsAt, "2026-12-07T21:30:00.000Z");
  assert.equal(salon.workerCalls.find(({ operation }) => operation === "revise")?.proposal, original.proposal);
  assert.deepEqual(salon.trustedCalls, []);
  assert.equal(salon.appointment().startsAt, THREE);
  assert.equal((await salon.request({ operation: "decide", request: original.request, proposal: original.proposal, decision: "yes" }, true)).status, 409);
  await salon.turn("Go ahead");
  assert.equal(salon.appointment().startsAt, revised.input.startsAt);
});

test("maybe re-asks the read-back once and leaves the same card waiting", async (t) => {
  const salon = page(t);
  await salon.connect();
  const first = await salon.turn("move");
  const second = await salon.turn("Maybe");
  assert.equal(second.answer, first.answer);
  assert.equal(second.card, first.card);
  const third = await salon.turn("Maybe");
  assert.equal(third.answer, undefined);
  assert.equal(third.card, first.card);
  assert.equal(salon.appointment().startsAt, THREE);
});

test("a staff name after yes is an edit and needs a new decision", async (t) => {
  const salon = page(t);
  await salon.connect();
  const { card: original } = await salon.turn("move");
  const { card: revised, answer } = await salon.turn("reviseName");
  assert.equal(revised.request, original.request);
  assert.notEqual(revised.proposal, original.proposal);
  assert.match(answer, /Sam Patel/);
  assert.equal(salon.appointment().startsAt, THREE);
  assert.deepEqual(salon.trustedCalls, []);
});

test("barge-in during the read-back cannot confirm it", async (t) => {
  const salon = page(t);
  await salon.connect();
  const first = await salon.turn("move", { interrupt: true });
  const second = await salon.turn("Yes");
  assert.equal(second.answer, first.answer);
  assert.equal(salon.appointment().startsAt, THREE);
  assert.deepEqual(salon.trustedCalls, []);
  await salon.turn("Yes");
  assert.equal(salon.appointment().startsAt, FOUR);
});

test("history reads back the host's last change and undo needs a new yes", async (t) => {
  const salon = page(t);
  await salon.connect();
  const { card } = await salon.turn("move");
  await salon.client.decide(card, "yes");
  assert.equal(salon.appointment().startsAt, FOUR);
  const { answer } = await salon.turn("history");
  assert.match(answer, /Priya Sharma.*3 PM.*4 PM/);
  const history = await (await salon.request({ operation: "history" })).json();
  assert.equal(history.length, 1);
  assert.equal(history[0].readBack, answer);
  assert.equal(history[0].undo, "available");
  const undo = await salon.turn("undo");
  assert.equal(undo.card.operation, "undo");
  assert.match(undo.answer, /undo.*Priya Sharma/i);
  assert.equal(salon.appointment().startsAt, FOUR);
  await salon.turn("Yes");
  assert.equal(salon.appointment().startsAt, THREE);
  const audit = await (await salon.request({ operation: "audit", request: card.request })).json();
  assert.equal(audit.find(({ event }) => event === "confirmed")?.source, "tap");
  assert.equal(audit.find(({ event }) => event === "undo.confirmed")?.source, "voice");
  assert.equal((await (await salon.request({ operation: "history" })).json())[0].undo, "done");
});

test("a rejected edit disarms the prior details and a hidden card cannot authorize voice", async (t) => {
  const salon = page(t);
  await salon.connect();
  await salon.turn("move");
  const { answer, card } = await salon.turn("blockedEdit");
  assert.match(answer, /Chen Wei.*4:15|Chen Wei.*four fifteen/i);
  assert.equal(card, undefined);
  await salon.turn("Yes");
  assert.equal(salon.appointment().startsAt, THREE);
  salon.freeTheLaterSlot();
  await salon.turn("revise");
  salon.showCard(false);
  await salon.turn("Yes");
  assert.deepEqual(salon.trustedCalls, []);
  assert.equal(salon.appointment().startsAt, THREE);
});

test("browser opt-in and exact displayed revision are both required", async (t) => {
  for (const enabled of [false, true]) {
    const salon = page(t, enabled);
    await salon.connect();
    const { card } = await salon.turn("move");
    await salon.turn(enabled ? "Maybe" : "regularReply", {
      inject(turn) {
        salon.deliver({
          type: "spoken-decision",
          turn,
          request: card.request,
          proposal: enabled ? "wrong-revision" : card.proposal,
          decision: "yes",
        });
      },
    });
    assert.deepEqual(salon.trustedCalls, []);
    assert.equal(salon.appointment().startsAt, THREE);
    if (!enabled)
      assert.equal((await salon.request({ operation: "decide", request: card.request, proposal: card.proposal, decision: "yes", source: "voice" }, true)).status, 403);
  }
});

test("a spoken decline closes the revision and records its source", async (t) => {
  const salon = page(t);
  await salon.connect();
  const { card } = await salon.turn("move");
  await salon.turn("Don't.");
  await salon.turn("Yes.");
  assert.equal(salon.appointment().startsAt, THREE);
  assert.equal(salon.trustedCalls.length, 1);
  assert.equal(salon.client.getSnapshot().confirmation, undefined);
  const audit = await (await salon.request({ operation: "audit", request: card.request })).json();
  assert.equal(audit.at(-1).event, "declined");
  assert.equal(audit.at(-1).source, "voice");
});

test("history returns at most ten completed changes owned by this staff member", async (t) => {
  const salon = page(t);
  for (let index = 0; index < 12; index++) {
    const request = `change-${index}`;
    const proposed = await salon.request({
      operation: "propose", request, action: "moveAppointment",
      input: { appointmentId: "a05", time: index % 2 ? "3 PM" : "4 PM" },
    });
    assert.ok(proposed.ok);
    const { proposal } = await proposed.json();
    const response = await salon.request({ operation: "decide", request, proposal, decision: "yes" }, true);
    assert.equal((await response.json()).status, "done");
  }
  const read = await salon.request({ operation: "prefetch", request: "read", action: "listAppointments", input: {} });
  assert.equal((await read.json()).status, "done");
  const changes = await (await salon.request({ operation: "history" })).json();
  assert.deepEqual(changes.map(({ request }) => request), Array.from({ length: 10 }, (_, i) => `change-${11 - i}`));
  assert.ok(changes.every(({ readBack, undo }) => /Priya Sharma/.test(readBack) && undo === "available"));
  assert.deepEqual(await salon.historyFor("maple", "s2"), []);
  assert.deepEqual(await salon.historyFor("lotus", "s1"), []);
});
