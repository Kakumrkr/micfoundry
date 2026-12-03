import assert from "node:assert/strict";
import { openSalonData } from "../dist/index.js";
import { createSession } from "./session.mjs";
import { policy } from "./recording.mjs";

function recordedAdapter() {
  let queue = [];
  return {
    model: {
      policy,
      async complete(_messages, _tools, _signal, started, textDelta) {
        const next = queue.shift();
        assert.ok(next, "Unexpected model request");
        started?.();
        if (next.text) textDelta?.(next.text);
        return structuredClone(next);
      },
    },
    load(replies) { queue = [...replies]; },
    check() { assert.equal(queue.length, 0, "Recorded model replies were left unread"); },
  };
}

function packets(frames) {
  return frames.flatMap(({ packet }) => packet ? [packet] : []);
}

function reference({ request, proposal }) {
  return JSON.stringify([request, proposal]);
}

function cards(frames) {
  return packets(frames).flatMap(({ confirmation }) => confirmation ? [confirmation] : []);
}

function cardInput({ action, input, operation, preview }) {
  return { action, input, operation, preview };
}

/** Re-run one practice-session download with fresh authenticated host state. */
export async function replaySalonScenario(scenario, { model } = {}) {
  assert.equal(scenario.version, 1);
  assert.equal(scenario.exchanges.length, scenario.turns.length);
  const tape = recordedAdapter();
  const session = createSession({ ...scenario, devtools: true, replayModel: model ?? tape.model });
  const references = new Map();
  let applied = 0;
  try {
    for (const [index, { request, frames }] of scenario.exchanges.entries()) {
      const { replies, calls, mode } = scenario.turns[index];
      if (!model) tape.load(replies);
      const actualFrames = await session.scripted(request.text, request.id, request.screen, { spoken: mode !== "typed" });
      if (!model) tape.check();
      const replayed = session.devtools().scenario;
      assert.deepEqual(replayed.turns[index].calls, calls, `Turn ${index + 1} calls`);
      const expectedCards = cards(frames);
      const actualCards = cards(actualFrames);
      assert.deepEqual(actualCards.map(cardInput), expectedCards.map(cardInput));
      for (const [i, expected] of expectedCards.entries())
        references.set(reference(expected), actualCards[i]);
      const captions = (items) => packets(items).filter(({ type, role }) =>
        type === "caption" && (!model || role === "user"));
      assert.deepEqual(captions(actualFrames), captions(frames));
      for (const { after, operation, decision, source, ...old } of scenario.decisions) {
        if (after !== index + 1) continue;
        const card = references.get(reference(old));
        assert.ok(card, "Decision has no matching replayed proposal");
        if (source === "voice") {
          assert.ok(packets(actualFrames).some((packet) => packet.type === "spoken-decision" &&
            reference(packet) === reference(card) && packet.decision === decision));
        }
        const response = await session.decide({
          operation, decision, source, request: card.request, proposal: card.proposal,
        });
        assert.ok(response.ok, `Replayed decision returned HTTP ${response.status}`);
        applied++;
      }
    }
    assert.equal(applied, scenario.decisions.length);
    assert.deepEqual(session.devtools().scenario.snapshot, scenario.snapshot);
  } finally {
    session.close();
  }
}

function assertFields(object, fields, label) {
  assert.ok(object, `Missing ${label}`);
  for (const [key, value] of Object.entries(fields))
    assert.deepEqual(object[key], value, `${label} ${key} differs`);
}

function modelReplies(replies) {
  return replies.map(({ call, input, text }, index) => call
    ? { call: { id: `step-${index}`, type: "function", function: { name: call, arguments: JSON.stringify(input) } } }
    : { text });
}

function seededSnapshot(tenantId) {
  const data = openSalonData();
  try { return data.snapshot(tenantId); }
  finally { data.close(); }
}

function verifyOutcome(frames, { host, captions }, expected) {
  const actualCards = cards(frames);
  if (expected.card) {
    const [action, input, operation] = expected.card;
    assert.equal(actualCards.length, 1, `Expected ${action} card`);
    assert.equal(actualCards[0].action, action);
    assert.equal(actualCards[0].operation, operation);
    assertFields(actualCards[0].input, input, action);
  } else {
    assert.equal(actualCards.length, 0, "Unexpected confirmation");
  }
  if (expected.answer)
    assert.match(captions.join(" "), new RegExp(expected.answer, "is"), "Reply missed the expected outcome");
  if (expected.result) {
    const [action, pattern] = expected.result;
    const results = host.filter(({ response }) => response.action === action && response.status === "done");
    assert.ok(results.some(({ response }) => new RegExp(pattern, "is").test(JSON.stringify(response.result))),
      `Missing matching ${action} result for ${pattern}`);
  }
  if (expected.clarify)
    assert.ok(host.some(({ response }) => new RegExp(expected.clarify, "i").test(response.clarify?.question ?? "")),
      `Host did not clarify ${expected.clarify}`);
  if (expected.forbid)
    assert.ok(host.some(({ command, response }) => command.action === expected.forbid &&
      response.error === "Action forbidden"), "Permission check did not refuse the write");
  return actualCards[0];
}

/** Score host outcomes and durable state, allowing alternate valid model wording and calls. */
export async function evaluateSalonScenario(scenario, model) {
  const { tenantId = "maple", role = "front-desk", steps, changes = [], added } = scenario;
  const tape = recordedAdapter();
  const session = createSession({ tenantId, role, devtools: true, replayModel: model ?? tape.model });
  const initial = seededSnapshot(tenantId);
  let previous = initial;
  let card;
  try {
    for (const [index, step] of steps.entries()) {
      tape.load(modelReplies(step.replies));
      const frames = await session.scripted(step.text, `turn-${index + 1}`, step.screen ?? {}, { spoken: step.spoken ?? false });
      if (!model) tape.check();
      const { scenario: saved, turns } = session.devtools();
      assert.deepEqual(saved.snapshot, previous, "The diary changed before a trusted decision");
      try {
        card = verifyOutcome(frames, turns.at(-1), step.expect ?? {}) ?? card;
      } catch (error) {
        const activity = turns.at(-1).host.map(({ command, response }) =>
          [command.operation, command.action ?? response.action, response.status ??
            (response.clarify ? "clarified" : "rejected")].filter(Boolean).join(" "));
        assert.fail(`Turn ${index + 1}: ${error.message.split("\n")[0]} [${activity.join(", ")}]`);
      }
      const voice = packets(frames).find(({ type }) => type === "spoken-decision");
      assert.equal(voice?.decision, step.voice, "Unexpected spoken decision");
      const decision = step.tap ?? step.voice;
      if (decision) {
        assert.ok(card, "Expected a visible proposal before a decision");
        if (voice) assert.equal(reference(voice), reference(card), "Spoken decision must target the active card");
        const response = await session.decide({
          operation: card.operation ?? "decide", request: card.request, proposal: card.proposal,
          decision, source: voice ? "voice" : "tap",
        });
        assert.ok(response.ok, `Decision returned HTTP ${response.status}`);
        card = undefined;
        previous = session.devtools().scenario.snapshot;
      }
    }
    const expected = structuredClone(initial);
    for (const { id, ...fields } of changes) {
      const row = expected.appointments.find((appointment) => appointment.id === id);
      assert.ok(row, `Unknown practice appointment ${id}`);
      Object.assign(row, fields);
    }
    if (added) {
      const original = new Set(initial.appointments.map(({ id }) => id));
      const newRows = previous.appointments.filter(({ id }) => !original.has(id));
      assert.equal(newRows.length, 1);
      assertFields(newRows[0], added, "New booking");
      expected.appointments.push(newRows[0]);
      expected.appointments.sort((a, b) => a.id.localeCompare(b.id));
    }
    assert.deepEqual(previous, expected, "Final salon snapshot differs");
  } finally {
    session.close();
  }
}
