import assert from "node:assert/strict";
import { once } from "node:events";
import { test } from "node:test";
import { prompts } from "../demo/prompts.js";
import { recordedModel, policy } from "../demo/recording.mjs";
import { startSalonDesk } from "../demo/server.mjs";

async function fixture(t, { quota = () => undefined, sessionMs = 300_000, invite = "test-invite" } = {}) {
  const server = startSalonDesk({ port: 0, hosted: { invite, quota, sessionMs }, live: {
    model: recordedModel(), speech: { policy, async *synthesize() { yield Int16Array.of(1); } },
    async join(options) {
      return { credentials: { url: "wss://example.invalid", token: "listener" }, async close() {}, options };
    },
  } });
  await once(server, "listening");
  t.after(() => new Promise((done) => { server.close(done); server.closeAllConnections(); }));
  const origin = `http://127.0.0.1:${server.address().port}`;
  async function post(path, body, key, invitation = invite, source = origin) {
    return fetch(`${origin}/salon/${path}`, { method: "POST", headers: {
      origin: source, ...(key && { authorization: `Bearer ${key}` }),
      ...(invitation && { "x-demo-invite": invitation }),
    }, body: JSON.stringify(body) });
  }
  const session = () => post("session", { tenantId: "maple", role: "front-desk" }).then((result) => result.json());
  return { origin, post, session };
}

test("hosted salon uses an invitation, an isolated diary and a single microphone slot", async (t) => {
  const { origin, post, session } = await fixture(t);
  assert.equal((await fetch(`${origin}/health`)).status, 200);
  const first = await session();
  const second = await session();
  assert.equal(first.diary.tenant.id, "maple");
  assert.deepEqual(first.diary, second.diary);
  assert.notEqual(first.key, second.key);
  assert.equal((await post("join", {}, first.key, "incorrect")).status, 403);
  assert.equal((await post("join", {}, first.key, undefined, "https://example.org")).status, 403);
  assert.equal((await post("join", {}, first.key)).status, 200);
  const queued = await post("join", {}, second.key);
  assert.equal(queued.status, 503);
  assert.ok(queued.headers.get("retry-after"));
  assert.match((await queued.json()).message, /queue/i);
  assert.equal((await post("decision", { operation: "decide" }, second.key)).status, 403);
  assert.equal((await post("close", {}, first.key)).status, 204);
  assert.equal((await post("join", {}, second.key)).status, 200);
});

test("hosted joins report quota and expire, releasing the voice slot", async (t) => {
  let quota = "low";
  const { origin, post, session } = await fixture(t, { quota: () => quota, sessionMs: 100, invite: null });
  const first = await session();
  assert.equal((await post("join", {}, first.key)).status, 429);
  quota = undefined;
  const joined = await post("join", {}, first.key);
  assert.equal(joined.status, 200);
  assert.ok((await joined.json()).expiresAt > Date.now());
  await new Promise((resolve) => setTimeout(resolve, 130));
  assert.equal((await fetch(`${origin}/salon/telemetry`, { headers: { authorization: `Bearer ${first.key}` } })).status, 401);
  const second = await session();
  assert.equal((await post("join", {}, second.key)).status, 200);
});

test("the hosted worker proposes a move through the real salon host before a trusted yes", async (t) => {
  const turns = [];
  const server = startSalonDesk({ port: 0, hosted: {}, live: {
    model: recordedModel(), speech: { policy, async *synthesize() { yield Int16Array.of(1); } },
    async join({ reply }) {
      for (const [index, text] of [prompts.move, prompts.sharma].entries()) {
        await Array.fromAsync(reply(new Int16Array(), {
          id: `hosted-${index}`, text, screen: { day: "2026-12-07" }, signal: new AbortController().signal,
          async emit(packet) { turns.push(packet); }, async invokeUi() { return { ok: false }; },
        }));
      }
      return { credentials: {}, async close() {} };
    },
  } });
  await once(server, "listening");
  t.after(() => new Promise((done) => { server.close(done); server.closeAllConnections(); }));
  const origin = `http://127.0.0.1:${server.address().port}`;
  async function post(path, input, key) {
    return fetch(`${origin}/salon/${path}`, { method: "POST", headers: {
      origin, ...(key && { authorization: `Bearer ${key}` }),
    }, body: JSON.stringify(input) });
  }
  const { key, diary } = await (await post("session", { tenantId: "maple", role: "front-desk" })).json();
  assert.equal(diary.bookings.find(({ id }) => id === "a05").startsAt, "2026-12-07T20:00:00.000Z");
  assert.equal((await post("join", {}, key)).status, 200);
  const card = turns.findLast(({ confirmation }) => confirmation)?.confirmation;
  assert.equal(card.action, "moveAppointment");
  const decision = await post("decision", { operation: "decide", request: card.request, proposal: card.proposal, decision: "yes", source: "tap" }, key);
  assert.equal(decision.status, 200);
  const { diary: updated } = await decision.json();
  assert.equal(updated.bookings.find(({ id }) => id === "a05").startsAt, "2026-12-07T21:00:00.000Z");
});
