import assert from "node:assert/strict";
import { test } from "node:test";
import { createReplayTransport, createVoiceClient } from "../../browser-sdk/dist/index.js";
import { startSalonDesk } from "../demo/server.mjs";
import { replaySalonScenario } from "../demo/scenario-runner.mjs";

test("an opted-in salon session exports exact turns for the real host and browser replay", async (t) => {
  const server = startSalonDesk({ port: 0, devtools: true });
  if (!server.listening) await new Promise((resolve) => server.once("listening", resolve));
  t.after(() => new Promise((resolve) => { server.close(resolve); server.closeAllConnections(); }));
  const origin = `http://127.0.0.1:${server.address().port}`;
  const send = (path, body, key) => fetch(`${origin}/salon/${path}`, {
    method: body === undefined ? "GET" : "POST",
    headers: { origin, ...(key && { authorization: `Bearer ${key}` }) },
    ...(body !== undefined && { body: JSON.stringify(body) }),
  });
  const { key } = await (await send("session", { tenantId: "maple", role: "front-desk" })).json();
  assert.equal((await send("devtools")).status, 401);
  const utterances = ["Move Priya's 3 PM to 4", "Priya Sharma"];
  const screen = { day: "2026-12-07" };
  let card;
  for (const [index, text] of utterances.entries()) {
    const response = await send("turn", { type: "typed", id: `saved-${index}`, text, screen }, key);
    assert.ok(response.ok);
    for (const frame of await response.json()) card = frame.packet?.confirmation ?? card;
  }
  const decision = await send("decision", {
    operation: "decide", request: card.request, proposal: card.proposal, decision: "yes", source: "tap",
  }, key);
  assert.ok(decision.ok);
  const { scenario, turns } = await (await send("devtools", undefined, key)).json();
  assert.deepEqual(scenario.exchanges.map(({ request }) => request.text), utterances);
  assert.deepEqual(scenario.exchanges[0].request.screen, screen);
  assert.equal(scenario.turns[0].replies[0].call.function.name, "listAppointments");
  assert.deepEqual(scenario.turns[1].calls[0].input, { appointmentId: "a05", time: "4 PM" });
  assert.equal(turns[1].modelCalls[0].name, "moveAppointment");
  assert.equal(scenario.snapshot.appointments.find(({ id }) => id === "a05").startsAt, "2026-12-07T21:00:00.000Z");
  assert.ok(turns[1].host.some(({ response }) => response.status === "pending"));
  assert.ok(turns[1].stages.some(({ stage }) => stage === "tool"));
  const telemetry = await (await send("telemetry", undefined, key)).text();
  assert.doesNotMatch(telemetry, /Priya|appointmentId/);
  await replaySalonScenario(scenario);

  const client = createVoiceClient({
    transport: createReplayTransport(scenario, { playAudio() {} }),
    getScreenContext: () => screen,
    async decide() {},
  });
  t.after(() => client.disconnect());
  await client.connect();
  for (const text of utterances) await client.submitText(text);
  assert.equal(client.getSnapshot().confirmation.action, "moveAppointment");
});

test("the devtools endpoint is disabled by default", async (t) => {
  const server = startSalonDesk({ port: 0 });
  if (!server.listening) await new Promise((resolve) => server.once("listening", resolve));
  t.after(() => new Promise((resolve) => { server.close(resolve); server.closeAllConnections(); }));
  const origin = `http://127.0.0.1:${server.address().port}`;
  const session = await fetch(`${origin}/salon/session`, {
    method: "POST", headers: { origin }, body: JSON.stringify({ tenantId: "maple", role: "front-desk" }),
  });
  const { key } = await session.json();
  const turn = await fetch(`${origin}/salon/turn`, {
    method: "POST", headers: { origin, authorization: `Bearer ${key}` },
    body: JSON.stringify({ type: "typed", id: "ordinary-turn", text: "What's on Jordan's Wednesday?", screen: {} }),
  });
  assert.equal(turn.status, 200);
  assert.ok((await turn.json()).some(({ packet }) => packet?.type === "caption" && packet.role === "assistant"));
  assert.equal((await fetch(`${origin}/salon/devtools`, { headers: { authorization: `Bearer ${key}` } })).status, 404);
});
