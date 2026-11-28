import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import {
  ActionNotAppliedError,
  createActionServer,
  defineActions,
} from "@voice-toolkit/action-server";

function fixture(t) {
  const journalDirectory = mkdtempSync(join(tmpdir(), "mounted-actions-"));
  t.after(() => rmSync(journalDirectory, { recursive: true, force: true }));
  const sessions = new Map([
    ["alice", { tenantId: "north", userId: "1", permissions: ["rename"] }],
    ["bob", { tenantId: "south", userId: "1", permissions: ["rename"] }],
    ["cara", { tenantId: "north", userId: "2", permissions: ["rename"] }],
  ]);
  const records = new Map([
    ["north", new Map([["n", "original"]])],
    ["south", new Map([["s", "private"]])],
  ]);
  const calls = [];
  const manifest = defineActions([
    {
      name: "rename",
      description: "Rename an item",
      effect: "write",
      inputSchema: {
        type: "object",
        properties: { id: { type: "string" } },
        required: ["id"],
        additionalProperties: false,
      },
    },
  ]);
  const server = createActionServer({
    journalDirectory,
    manifest,
    authenticate: (req) =>
      sessions.get(req.headers.get("authorization")) ?? null,
    handlers: new Map([
      [
        "rename",
        {
          execute(user, { id }, request) {
            const rows = records.get(user.tenantId);
            if (!rows.has(id)) throw new ActionNotAppliedError();
            const previous = rows.get(id);
            rows.set(id, "renamed");
            calls.push([user.tenantId, user.userId, request]);
            return { result: "renamed", undoData: previous };
          },
          undo(user, { id }, previous) {
            records.get(user.tenantId).set(id, previous);
          },
        },
      ],
    ]),
  });
  async function send(token, data, userRoute = false) {
    const req = new Request("https://host.invalid/actions", {
      method: "POST",
      headers: { authorization: token, "Content-Type": "application/json" },
      body: JSON.stringify({ request: "shared-key", ...data }),
    });
    return (userRoute ? server.handleUser : server.handle)(req);
  }
  return { send, records, calls, sessions };
}

const propose = { operation: "propose", action: "rename", input: { id: "n" } };

test("both tenant and user own every request operation, including retries with identical keys", async (t) => {
  const { send, records, calls } = fixture(t);
  const { proposal } = await (await send("alice", propose)).json();
  const yes = { operation: "decide", proposal, decision: "yes" };
  for (const token of ["bob", "cara"]) {
    for (const command of [
      { operation: "status" },
      { operation: "audit" },
      { operation: "execute", proposal },
      { ...propose, operation: "revise", proposal },
      yes,
      { ...yes, decision: "no" },
      { ...yes, operation: "undo" },
    ])
      assert.equal((await send(token, command, true)).status, 404);
  }
  assert.equal((await send("alice", yes)).status, 403);
  assert.deepEqual(calls, []);
  const own = await (
    await send("bob", { ...propose, input: { id: "s" } })
  ).json();
  assert.notEqual(own.proposal, proposal);
  assert.equal((await send("bob", yes, true)).status, 409);
  for (let retry = 0; retry < 2; retry++)
    assert.equal(
      (await (await send("alice", yes, true)).json()).status,
      "done",
    );
  assert.deepEqual(calls, [["north", "1", "shared-key"]]);
  assert.equal(
    (await send("bob", { ...yes, operation: "undo" }, true)).status,
    409,
  );
  assert.equal(
    (await (await send("alice", { ...yes, operation: "undo" }, true)).json())
      .undo,
    "done",
  );
  assert.equal(records.get("north").get("n"), "original");
  assert.equal(records.get("south").get("s"), "private");
});

test("authentication, current grants and host record access fail closed", async (t) => {
  const { send, records, calls, sessions } = fixture(t);
  assert.equal((await send("unknown", propose)).status, 401);
  assert.equal(
    (await send("alice", { ...propose, tenantId: "south" })).status,
    400,
  );
  assert.equal(
    (await send("alice", { ...propose, input: { id: "s", tenantId: "south" } }))
      .status,
    409,
  );
  const { proposal } = await (
    await send("alice", { ...propose, input: { id: "s" } })
  ).json();
  const yes = { operation: "decide", proposal, decision: "yes" };
  sessions.get("alice").permissions = [];
  for (const command of [
    propose,
    { operation: "status" },
    { operation: "audit" },
    yes,
    { ...yes, operation: "undo" },
  ])
    assert.equal((await send("alice", command, true)).status, 403);
  sessions.get("alice").permissions = ["rename"];
  assert.equal(
    (await (await send("alice", yes, true)).json()).status,
    "failed",
  );
  assert.equal(records.get("south").get("s"), "private");
  assert.deepEqual(calls, []);
});
