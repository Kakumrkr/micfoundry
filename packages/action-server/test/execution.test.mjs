import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import {
  ActionNotAppliedError,
  defineActions,
  openActionExecutor,
} from "@voice-toolkit/action-server";

const schema = {
  type: "object",
  additionalProperties: false,
  required: ["item"],
  properties: {
    item: {
      type: "object",
      additionalProperties: false,
      required: ["id", "label"],
      properties: { id: { type: "string" }, label: { type: "string" } },
    },
  },
};
const declarations = [
  { name: "rename", effect: "write" },
  { name: "remove", effect: "destructive" },
  { name: "find", effect: "read" },
  { name: "inspect", effect: "read", confirmation: "required" },
].map((action) => ({
  ...action,
  description: action.name,
  inputSchema: schema,
}));
const manifest = defineActions(declarations);
const input = () => ({ item: { id: "42", label: "Desk lamp" } });

function executor(handler, path, window) {
  const handlers = new Map(declarations.map(({ name }) => [name, handler]));
  return openActionExecutor(path, manifest, handlers, window);
}

function open(t, handler, window) {
  const host = executor(handler, ":memory:", window);
  t.after(() => host.close());
  return host;
}

function disk(t) {
  const dir = mkdtempSync(join(tmpdir(), "action-execution-"));
  const path = join(dir, "journal.db");
  const hosts = [];
  t.after(() => {
    for (const host of hosts) host.close();
    rmSync(dir, { recursive: true, force: true });
  });
  return {
    path,
    dir,
    connect(handler) {
      const host = executor(handler, path);
      hosts.push(host);
      return host;
    },
  };
}

test("old journal rows survive migration to prepared revisions and retries use the original inputs", async (t) => {
  const { path, connect } = disk(t);
  const legacy = new DatabaseSync(path);
  legacy.exec(`
    CREATE TABLE requests (
      request TEXT PRIMARY KEY, proposal TEXT NOT NULL UNIQUE, action TEXT NOT NULL,
      input TEXT NOT NULL, confirmation TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'pending',
      result TEXT, receipt TEXT, undo TEXT NOT NULL DEFAULT 'unavailable', deadline INTEGER
    ) STRICT;
  `);
  legacy.prepare(`INSERT INTO requests(request, proposal, action, input, confirmation)
    VALUES ('legacy', 'prior', 'rename', ?, 'required')`).run(JSON.stringify(input()));
  legacy.close();

  let preparations = 0;
  const handler = {
    prepare({ item }) {
      preparations++;
      return { input: { id: item.id }, readBack: "Apply this change?", preview: { id: item.id } };
    },
    execute(args) { return { result: args }; },
  };
  const host = connect(handler);
  assert.deepEqual(host.status("legacy").input, input());
  assert.deepEqual((await host.decide("legacy", "prior", "yes")).result, input());
  const prepared = host.propose("new", "rename", input());
  const reopened = connect(handler);
  const reordered = { item: { label: "Desk lamp", id: "42" } };
  assert.deepEqual(reopened.propose("new", "rename", reordered), prepared);
  assert.equal(preparations, 1);
  const done = await reopened.decide("new", prepared.proposal, "yes");
  assert.deepEqual(done.result, { id: "42" });
  assert.equal(done.readBack, "Apply this change?");
  assert.deepEqual(done.preview, { id: "42" });
});

test("only a yes to the current immutable proposal can run a change or a sensitive read", async (t) => {
  for (const name of ["rename", "remove", "inspect"]) {
    const calls = [];
    const host = open(t, {
      execute(args) {
        calls.push(args);
        return { result: true };
      },
    });
    const args = input();
    const first = host.propose("request", name, args);
    assert.equal(first.status, "pending");
    first.input.item.label = "caller edited the read-back";
    args.item.label = "Revised";
    assert.deepEqual(host.status("request").input, input());
    assert.throws(() => host.propose("request", name, args), /different/);
    assert.throws(() => host.propose("request", "find", input()), /different/);
    assert.throws(
      () => host.revise("request", first.proposal, name, {}),
      /Invalid inputs/,
    );
    const current = host.revise("request", first.proposal, name, args);
    args.item.label = "Skip confirmation";
    assert.notEqual(first.proposal, current.proposal);
    await assert.rejects(
      host.decide("request", first.proposal, "yes"),
      /Stale/,
    );
    await assert.rejects(host.decide("request", undefined, "yes"), /Stale/);
    assert.throws(
      () => host.decide("request", current.proposal, "maybe"),
      /yes or no/,
    );
    await assert.rejects(
      host.execute("request", current.proposal),
      /confirmation/,
    );
    assert.deepEqual(calls, []);
    const done = await host.decide("request", current.proposal, "yes");
    assert.equal(done.status, "done");
    assert.deepEqual(calls, [{ item: { id: "42", label: "Revised" } }]);
    const events = host.audit("request");
    assert.deepEqual(
      events.map((e) => e.event),
      [
        "proposed",
        "superseded",
        "proposed",
        "confirmed",
        "execute.running",
        "execute.done",
      ],
    );
    assert.equal(events[3].proposal, current.proposal);
    assert.ok(!JSON.stringify(events).includes("Revised"));
  }
});

test("declining closes the request, and an ordinary read runs without a confirmation", async (t) => {
  let calls = 0;
  const host = open(t, {
    execute() {
      return { result: ++calls };
    },
  });
  const { proposal } = host.propose("request", "remove", input());
  assert.equal(
    (await host.decide("request", proposal, "no")).status,
    "cancelled",
  );
  assert.equal(
    (await host.decide("request", proposal, "yes")).status,
    "cancelled",
  );
  assert.throws(
    () => host.revise("request", proposal, "remove", input()),
    /closed/,
  );
  assert.deepEqual(
    host.audit("request").map((e) => e.event),
    ["proposed", "declined"],
  );
  const read = host.propose("read", "find", input());
  await assert.rejects(host.decide("request", read.proposal, "yes"), /Stale/);
  assert.equal((await host.execute("read", read.proposal)).result, 1);
  assert.equal(calls, 1);
});

test("overlapping retries across two connections execute and undo the host change once", async (t) => {
  const db = disk(t);
  const execution = Promise.withResolvers();
  const reversal = Promise.withResolvers();
  let label = "Original";
  let writes = 0;
  let undos = 0;
  const handler = {
    async execute({ item }, request) {
      assert.equal(request, "123");
      const old = label;
      writes++;
      label = item.label;
      await execution.promise;
      return { result: { label }, undoData: old };
    },
    async undo({ item }, old, request) {
      assert.equal(item.label, label);
      assert.equal(request, "123");
      undos++;
      label = old;
      await reversal.promise;
    },
  };
  const a = db.connect(handler);
  const b = db.connect(handler);
  const { proposal } = a.propose("123", "rename", input());
  assert.equal(
    b.propose("123", "rename", { item: { label: "Desk lamp", id: "42" } })
      .proposal,
    proposal,
  );
  const first = a.decide("123", proposal, "yes");
  assert.equal((await b.decide("123", proposal, "yes")).status, "running");
  assert.throws(() => b.revise("123", proposal, "rename", input()), /closed/);
  await assert.rejects(b.undo("123", proposal, "yes"), /unavailable/);
  execution.resolve();
  assert.deepEqual((await first).result, { label: "Desk lamp" });
  assert.equal((await b.decide("123", proposal, "yes")).undo, "available");
  await assert.rejects(b.undo("123", proposal, "no"), /confirmation/);
  await assert.rejects(b.undo("123", "wrong", "yes"), /Stale/);
  const undo = b.undo("123", proposal, "yes");
  assert.equal((await a.undo("123", proposal, "yes")).undo, "running");
  reversal.resolve();
  assert.equal((await undo).undo, "done");
  const reopened = db.connect(handler);
  assert.equal((await reopened.undo("123", proposal, "yes")).undo, "done");
  assert.equal((await reopened.decide("123", proposal, "yes")).status, "done");
  assert.equal(label, "Original");
  assert.equal(writes, 1);
  assert.equal(undos, 1);
  assert.deepEqual(
    reopened.audit("123").map((e) => e.event),
    [
      "proposed",
      "confirmed",
      "execute.running",
      "execute.done",
      "undo.confirmed",
      "undo.running",
      "undo.done",
    ],
  );
});

test("definite rejection and ambiguous outcomes remain distinct on execution and undo retries", async (t) => {
  for (const operation of ["execute", "undo"]) {
    for (const [error, expected] of [
      [new ActionNotAppliedError(), "failed"],
      [new Error("reply lost"), "unknown"],
    ]) {
      let calls = 0;
      function fail() {
        calls++;
        throw error;
      }
      const host = open(t, {
        execute:
          operation === "execute"
            ? fail
            : () => ({ result: true, undoData: null }),
        undo: fail,
      });
      const { proposal } = host.propose("key", "rename", input());
      const run = () => host.decide("key", proposal, "yes");
      if (operation === "undo") await run();
      const attempt =
        operation === "undo" ? () => host.undo("key", proposal, "yes") : run;
      const field = operation === "undo" ? "undo" : "status";
      assert.equal((await attempt())[field], expected);
      assert.equal((await attempt())[field], expected);
      assert.equal(calls, 1);
      assert.equal(host.audit("key").at(-1).event, `${operation}.${expected}`);
    }
  }
});

test("undo expires at the deadline and needs a host receipt and handler", async (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: 1_000 });
  for (const [handler, expected] of [
    [
      { execute: () => ({ result: true, undoData: null }), undo: assert.fail },
      "expired",
    ],
    [{ execute: () => ({ result: true }), undo: assert.fail }, "unavailable"],
    [{ execute: () => ({ result: true, undoData: null }) }, "unavailable"],
  ]) {
    const host = open(t, handler, 10);
    const { proposal } = host.propose("key", "rename", input());
    const done = await host.decide("key", proposal, "yes");
    if (expected === "expired") assert.equal(done.undoUntil, Date.now() + 10);
    t.mock.timers.tick(10);
    assert.equal(host.status("key").undo, expected);
    await assert.rejects(
      host.undo("key", proposal, "yes"),
      new RegExp(expected),
    );
  }
});

test("after worker loss, a persisted claim blocks replay even if the side effect already happened", async (t) => {
  for (const phase of ["execute", "undo"]) {
    const db = disk(t);
    const { dir, path } = db;
    const marker = join(dir, "changes");
    const host = db.connect({ execute: assert.fail, undo: assert.fail });
    const { proposal } = host.propose("key", "rename", input());
    const child = spawnSync(
      process.execPath,
      [
        "--input-type=module",
        "-e",
        `
      import { appendFileSync } from "node:fs";
      import { defineActions, openActionExecutor } from "@voice-toolkit/action-server";
      const [path, proposal, marker, phase] = process.argv.slice(1);
      function stop() { appendFileSync(marker, phase); process.exit(17); }
      const host = openActionExecutor(path, defineActions(${JSON.stringify(declarations)}), new Map([
        ["rename", { execute: phase === "execute" ? stop : () => ({ result: true, undoData: true }), undo: stop }]
      ]));
      await host.decide("key", proposal, "yes");
      await host.undo("key", proposal, "yes");
    `,
        path,
        proposal,
        marker,
        phase,
      ],
      {
        cwd: fileURLToPath(new URL("..", import.meta.url)),
        encoding: "utf8",
        timeout: 15_000,
      },
    );
    assert.equal(child.status, 17, child.error?.message ?? child.stderr);
    const field = phase === "execute" ? "status" : "undo";
    const retry = () =>
      phase === "execute"
        ? host.decide("key", proposal, "yes")
        : host.undo("key", proposal, "yes");
    assert.equal((await retry())[field], "running");
    assert.equal(host.markInterrupted("key", proposal)[field], "unknown");
    assert.equal((await retry())[field], "unknown");
    assert.equal(readFileSync(marker, "utf8"), phase);
    assert.equal(host.audit("key").at(-1).event, `${phase}.unknown`);
    assert.equal(
      host.audit("key").filter((e) => e.event === `${phase}.running`).length,
      1,
    );
  }
});
