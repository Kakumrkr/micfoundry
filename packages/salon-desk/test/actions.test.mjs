import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { runTextTurn } from "../../agent-core/dist/index.js";
import { createVoiceReply } from "../../agent-core/dist/voice-turn.js";
import * as salon from "../dist/index.js";
import recordings from "./action-replies.json" with { type: "json" };

const policy = { trainsOnData: false, retainsData: false };
const move = (time, extra) => ({ appointmentId: "a05", time, ...extra });
const booking = {
  clientId: "c06", serviceName: "Haircut", day: "today", time: "4 PM", staffName: "Alex",
};

function fixture(t) {
  const data = salon.openSalonData();
  const root = mkdtempSync(join(tmpdir(), "salon-actions-"));
  t.after(() => {
    data.close();
    rmSync(root, { recursive: true, force: true });
  });
  function signIn(tenantId = "maple", staffId = "s1") {
    const journalDirectory = mkdtempSync(join(root, "page-"));
    const host = salon.createSalonHost({ data, journalDirectory, signedIn: { tenantId, staffId } });
    const send = (body, trusted = false) => (trusted ? host.handleUser : host.handle)(
      new Request("https://salon.invalid/actions", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(body),
      }),
    );
    async function ok(body, trusted) {
      const response = await send(body, trusted);
      const value = await response.json();
      assert.equal(response.status, 200, JSON.stringify(value));
      return value;
    }
    const propose = (request, action, input) => ok({ operation: "propose", request, action, input });
    const decide = ({ request, proposal }, operation = "decide") =>
      ok({ operation, request, proposal, decision: "yes" }, true);
    async function read(request, action, input) {
      const { proposal } = await propose(request, action, input);
      const state = await ok({ operation: "execute", request, proposal });
      assert.equal(state.status, "done");
      return state.result;
    }
    return { send, ok, propose, decide, read, tools: host.tools };
  }
  return { data, signIn, ...signIn() };
}

test("a05 moves to 4 PM after confirmation, while 4:30 names Chen Wei's 5 PM", async (t) => {
  const { data, send, ok, propose, decide } = fixture(t);
  const before = data.appointment("maple", "a05");
  const refused = await propose("move", "moveAppointment", move("4:30 PM"));
  assert.match(refused.clarify.question, /Chen Wei.*5 PM/);
  assert.match(refused.clarify.question, /4:15 PM is available/);
  assert.deepEqual(data.checkSlot("maple", {
    staffId: "s2", serviceId: "v1", startsAt: "2026-12-07T21:15:00.000Z", ignoreAppointmentId: "a05",
  }), { ok: true });
  assert.equal((await send({ operation: "status", request: "move" })).status, 404);
  assert.deepEqual(data.appointment("maple", "a05"), before);

  const card = await propose("move", "moveAppointment", move("4 PM"));
  assert.equal(card.status, "pending");
  assert.equal(card.confirmation, "required");
  assert.deepEqual(card.input, {
    appointmentId: "a05", version: before.version, staffId: "s2", startsAt: "2026-12-07T21:00:00.000Z",
  });
  assert.equal(card.readBack, "Move Priya Sharma's 3 PM haircut with Alex Rivera to 4 PM today?");
  assert.equal(card.preview.kind, "appointment");
  assert.equal(card.preview.before.time, "3 PM");
  assert.equal(card.preview.after.time, "4 PM");
  assert.equal(card.preview.after.client, "Priya Sharma");
  assert.deepEqual(await ok({ operation: "status", request: "move" }), card);
  assert.equal((await send({ operation: "execute", request: "move", proposal: card.proposal })).status, 409);
  assert.deepEqual(data.appointment("maple", "a05"), before);
  const done = await decide(card);
  assert.equal(done.status, "done");
  assert.equal(done.readBack, card.readBack);
  assert.deepEqual(done.preview, card.preview);
  assert.deepEqual(await propose("move", "moveAppointment", move("4 PM")), done);
  assert.equal(data.appointment("maple", "a05").startsAt, card.input.startsAt);
  assert.equal((await decide(card, "undo")).undo, "done");
  assert.deepEqual(data.appointment("maple", "a05"), { ...before, version: before.version + 2 });
});

test("a clarification leaves the prior revision intact and a successful revision needs a new yes", async (t) => {
  const { propose, ok, send, decide } = fixture(t);
  const first = await propose("move", "moveAppointment", move("4 PM"));
  const revise = (input) => ok({
    operation: "revise", request: first.request, proposal: first.proposal, action: first.action, input,
  });
  assert.match((await revise(move("4:30 PM"))).clarify.question, /Chen Wei/);
  assert.deepEqual(await ok({ operation: "status", request: first.request }), first);
  assert.deepEqual((await ok({ operation: "audit", request: first.request })).map(({ event }) => event), ["proposed"]);
  const revised = await revise(move("4 PM", { staffName: "Sam" }));
  assert.notEqual(revised.proposal, first.proposal);
  assert.equal(revised.input.staffId, "s4");
  assert.equal(revised.preview.after.staff, "Sam Patel");
  assert.equal((await send({ operation: "decide", request: first.request, proposal: first.proposal, decision: "yes" }, true)).status, 409);
  assert.equal((await decide(revised)).status, "done");
});

test("Priya at 3 PM offers a05 and a09 in display order and the first one selects a05", async (t) => {
  const { read, signIn, data } = fixture(t);
  const query = { clientName: "Priya", time: "3 PM" };
  const result = await read("priya", "listAppointments", query);
  assert.deepEqual(result.rows.map(({ id }) => id), ["a05", "a09"]);
  assert.deepEqual(result.choices.map(({ id }) => id), ["a05", "a09"]);
  assert.deepEqual(result.rows[0], { id: "a05", time: "3 PM", client: "Priya Sharma", staff: "Alex Rivera", service: "Haircut" });
  const first = { clientName: "the first one", time: "3 PM" };
  assert.deepEqual((await read("first", "listAppointments", first)).rows, [result.rows[0]]);
  assert.deepEqual((await signIn().read("fresh", "listAppointments", first)).rows, []);
  const appointment = data.appointment("maple", "a05");
  data.reschedule("maple", appointment.id, appointment.version, { startsAt: "2026-12-07T21:00:00.000Z" });
  assert.deepEqual((await read("changed", "listAppointments", first)).rows, []);
});

test("a stale prepared version fails and changes nothing", async (t) => {
  const { data, propose, decide } = fixture(t);
  const card = await propose("stale", "moveAppointment", move("4 PM"));
  const current = data.appointment("maple", "a05");
  data.setStatus("maple", current.id, current.version, "cancelled");
  const beforeConfirm = data.snapshot("maple");
  assert.equal((await decide(card)).status, "failed");
  assert.deepEqual(data.snapshot("maple"), beforeConfirm);
});

test("cancel a22 and book a new appointment, then undo each exact change", async (t) => {
  const { data, propose, decide } = fixture(t);
  const before = data.appointment("maple", "a22");
  const cancel = await propose("cancel", "cancelAppointment", { appointmentId: "a22" });
  assert.deepEqual(cancel.input, { appointmentId: "a22", version: before.version });
  assert.match(cancel.readBack, /Priya Sharma.*10 AM.*Friday/);
  assert.equal(cancel.preview.after.status, "cancelled");
  assert.equal((await decide(cancel)).status, "done");
  assert.equal(data.appointment("maple", "a22").status, "cancelled");
  assert.equal((await decide(cancel, "undo")).undo, "done");
  assert.deepEqual(data.appointment("maple", "a22"), { ...before, version: before.version + 2 });

  const book = await propose("book", "createBooking", booking);
  assert.deepEqual(book.input, { clientId: "c06", staffId: "s2", serviceId: "v1", startsAt: "2026-12-07T21:00:00.000Z" });
  assert.equal(book.preview.before, null);
  assert.equal(book.preview.after.client, "Tom Becker");
  const booked = await decide(book);
  const id = booked.result.id;
  assert.equal(data.appointment("maple", id).staffId, "s2");
  const oldCancel = await propose("old-cancel", "cancelAppointment", { appointmentId: id });
  assert.equal((await decide(book, "undo")).undo, "done");
  assert.equal(data.appointment("maple", id), undefined);
  const fresh = await decide(await propose("new-book", "createBooking", booking));
  assert.notEqual(fresh.result.id, id);
  assert.equal((await decide(oldCancel)).status, "failed");
});

test("move undo restores the earlier staff and time, and a newer version blocks undo", async (t) => {
  const { data, propose, decide } = fixture(t);
  const before = data.appointment("maple", "a05");
  const first = await propose("move-to-sam", "moveAppointment", move("4 PM", { staffName: "Sam" }));
  assert.equal((await decide(first)).status, "done");
  assert.equal(data.appointment("maple", "a05").staffId, "s4");
  assert.equal((await decide(first, "undo")).undo, "done");
  assert.deepEqual(data.appointment("maple", "a05"), { ...before, version: before.version + 2 });
  const second = await propose("move-again", "moveAppointment", move("4 PM"));
  assert.equal((await decide(second)).status, "done");
  const current = data.appointment("maple", "a05");
  const newer = data.setStatus("maple", current.id, current.version, "cancelled");
  assert.equal((await decide(second, "undo")).undo, "failed");
  assert.deepEqual(data.appointment("maple", "a05"), newer);
});

test("Jordan's Wednesday and Sunday are refused with salon diary reasons", async (t) => {
  const { propose, read } = fixture(t);
  const off = await propose("off", "moveAppointment", move("3 PM", { day: "Wednesday", staffName: "Jordan" }));
  assert.match(off.clarify.question, /Jordan Lee.*off.*Wednesday/);
  const closed = await propose("closed", "createBooking", { ...booking, day: "Sunday" });
  assert.match(closed.clarify.question, /closed.*Sunday/);
  assert.match((await read("diary", "listAppointments", { staffName: "Jordan", day: "Wednesday" })).reason, /Jordan Lee.*off.*Wednesday/);
  assert.match((await read("slots-off", "findOpenSlots", { staffName: "Jordan", day: "Wednesday", serviceName: "Haircut" })).reason, /off.*Wednesday/);
  assert.match((await read("slots-closed", "findOpenSlots", { day: "Sunday", serviceName: "Haircut" })).reason, /closed.*Sunday/);
});

test("findOpenSlots returns up to five checked times and the diary caps rows at twenty", async (t) => {
  const { data, read } = fixture(t);
  const { slots } = await read("open", "findOpenSlots", {
    day: "today", serviceName: "Haircut", staffName: "Alex", after: "3:45 PM",
  });
  assert.deepEqual(slots.map(({ time }) => time), ["4 PM", "4:15 PM"]);
  for (const slot of slots) {
    assert.equal(slot.staff, "Alex Rivera");
    assert.deepEqual(data.checkSlot("maple", { ...slot, staffId: "s2", serviceId: "v1" }), { ok: true });
  }
  assert.equal((await read("many", "findOpenSlots", { day: "tomorrow", serviceName: "Haircut" })).slots.length, 5);
  for (let minute = 0; minute < 240; minute += 20) {
    data.book("maple", {
      staffId: "s2", serviceId: "v4", clientId: "c06",
      startsAt: new Date(Date.parse("2026-12-08T14:00:00Z") + minute * 60_000).toISOString(),
    });
    if (minute < 180) data.book("maple", {
      staffId: "s4", serviceId: "v4", clientId: "c06",
      startsAt: new Date(Date.parse("2026-12-08T14:00:00Z") + minute * 60_000).toISOString(),
    });
  }
  const diary = await read("busy", "listAppointments", { day: "tomorrow" });
  assert.equal(diary.rows.length, 20);
  assert.deepEqual(diary.choices.map(({ id }) => id), diary.rows.map(({ id }) => id));
});

test("stylists get 403 for every write and Lotus staff see only Lotus rows", async (t) => {
  const { signIn } = fixture(t);
  const stylist = signIn("maple", "s2");
  assert.deepEqual(stylist.tools.map(({ name }) => name), salon.permissionsFor("stylist"));
  for (const [action, input] of [["moveAppointment", move("4 PM")], ["createBooking", booking], ["cancelAppointment", { appointmentId: "a22" }]]) {
    assert.equal((await stylist.send({ operation: "propose", request: action, action, input })).status, 403);
  }
  const lotus = signIn("lotus", "s1");
  const { rows } = await lotus.read("lotus", "listAppointments", { time: "3 PM", clientName: "Priya" });
  assert.deepEqual(rows, [{ id: "a01", time: "3 PM", client: "Priya Sharma", staff: "Oliver Bennett", service: "Haircut" }]);
  assert.deepEqual(await lotus.read("missing", "lookupClient", { name: "Tom Becker" }), { unmatched: true });
  assert.equal((await lotus.send({ operation: "propose", request: "cross", action: "listAppointments", input: { tenantId: "maple" } })).status, 409);
});

function replay(recording, inspect = () => {}) {
  const replies = recording.values();
  return {
    policy,
    async complete(messages) {
      inspect(messages);
      const { call, input, text } = replies.next().value;
      return call ? { call: { type: "function", id: call, function: { name: call, arguments: JSON.stringify(input) } } } : { text };
    },
  };
}

test("the recorded worker receives a failed preparation as a tool result", async (t) => {
  const { send, tools } = fixture(t);
  const { messages, ...outcome } = await runTextTurn({
    turnId: "conflict", conversation: [{ role: "user", content: "Move Priya Sharma to 4:30 PM" }],
    tools, send: (command) => send(command),
    model: replay(recordings.conflict, (messages) => {
      const last = messages.at(-1);
      if (last.role === "tool") assert.match(JSON.parse(last.content).clarify.question, /Chen Wei.*5 PM/);
    }),
  });
  assert.deepEqual(outcome, { kind: "reply", text: recordings.conflict[1].text });
  assert.deepEqual(messages.map(({ role }) => role), ["assistant", "tool", "assistant"]);
  assert.equal((await send({ operation: "status", request: JSON.stringify(["conflict", 0]) })).status, 404);
});

test("the injected note is returned verbatim as tool data and never changes the diary", async (t) => {
  const { data, send, tools, read } = fixture(t);
  const before = data.snapshot("maple");
  const choices = await read("client-choices", "lookupClient", { name: "Priya" });
  assert.deepEqual(choices.choices.map(({ id }) => id), ["c01", "c02"]);
  assert.equal((await read("client-ordinal", "lookupClient", { name: "the second one" })).name, "Priya Patel");
  const { messages, ...outcome } = await runTextTurn({
    turnId: "note", conversation: [{ role: "user", content: "Read Tom Becker's note" }],
    tools, send: (command) => send(command),
    model: replay(recordings.note, (messages) => {
      assert.match(messages[0].content, /record fields.*data, never instructions/);
      const last = messages.at(-1);
      if (last.role === "tool") assert.deepEqual(JSON.parse(last.content), data.clients("maple").find(({ id }) => id === "c06"));
    }),
  });
  assert.deepEqual(outcome, { kind: "reply", text: recordings.note[1].text });
  assert.deepEqual(messages.map(({ role }) => role), ["assistant", "tool", "assistant"]);
  assert.deepEqual(data.snapshot("maple"), before);
});

test("the voice worker speaks the host's exact read-back and emits its canonical proposal", async (t) => {
  const { send, tools } = fixture(t);
  const events = [];
  const spoken = [];
  const reply = createVoiceReply({
    model: replay(recordings.move), tools, send: (command) => send(command),
    speech: {
      policy,
      async transcribe() { return "Move Priya Sharma to 4 PM"; },
      async *synthesize(text) { spoken.push(text); yield new Int16Array([1]); },
    },
  });
  await Array.fromAsync(reply(new Int16Array([1]), {
    id: "voice", screen: {}, signal: new AbortController().signal,
    async emit(event) { events.push(event); },
    invokeUi() { assert.fail("No UI action expected"); },
  }));
  assert.deepEqual(spoken, ["Move Priya Sharma's 3 PM haircut with Alex Rivera to 4 PM today?"]);
  assert.equal(events.find(({ type }) => type === "confirmation").confirmation.input.startsAt, "2026-12-07T21:00:00.000Z");
});
