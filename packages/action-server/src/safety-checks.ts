import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { isDeepStrictEqual } from "node:util";
import type { ExecutionStatus } from "./execution.js";
import { defineActions, type JsonValue } from "./index.js";
import { createActionServer, type UserActionHandler, type UserContext } from "./server.js";

type Input = Parameters<UserActionHandler["execute"]>[1];

export interface SafetyFixture {
  manifest: ReturnType<typeof defineActions>;
  handlers: ReadonlyMap<string, UserActionHandler>;
  user: UserContext;
  action: string;
  inputs: readonly [Input, Input];
  read(): JsonValue;
  changedOnce(before: JsonValue, after: JsonValue): boolean;
}

function practiceFixture(): SafetyFixture {
  const manifest = defineActions([{
    name: "update",
    description: "Update a practice record",
    effect: "write",
    inputSchema: {
      type: "object", additionalProperties: false, required: ["value"],
      properties: { value: { type: "string", maxLength: 30 } },
    },
  }]);
  let value = "original";
  let writes = 0;
  return {
    manifest,
    handlers: new Map([["update", {
      prepare: (_user, input) => ({ input, readBack: "Apply the practice change?" }),
      execute(_user, input) {
        writes++;
        value = String(input.value);
        return { result: value, undoData: "original" };
      },
      undo() { value = "original"; },
    }]]),
    user: { tenantId: "practice", userId: "staff", permissions: ["update"] },
    action: "update",
    inputs: [{ value: "first" }, { value: "revised" }],
    read: () => ({ value, writes }),
    changedOnce: (_before, after) => isDeepStrictEqual(after, { value: "revised", writes: 1 }),
  };
}

/** Exercise the production routes with a private, disposable SQLite journal. */
export async function runSafetyChecks(fixture: SafetyFixture = practiceFixture()): Promise<{ name: string; passed: boolean }[]> {
  const { manifest, handlers, user, action, inputs, read, changedOnce } = fixture;
  const initial = structuredClone(read());
  const directory = await mkdtemp(join(tmpdir(), "voice-check-"));
  try {
    const server = createActionServer({
      manifest, handlers,
      journalDirectory: directory,
      authenticate: () => user,
    });
    const send = (command: object, trusted = false) =>
      (trusted ? server.handleUser : server.handle)(new Request("http://practice.invalid/actions", {
        method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(command),
      }));
    const request = "practice-update";
    const propose = { operation: "propose", action, request, input: inputs[0] };
    const extra = await Promise.all(["tenantId", "userId"].map((field) =>
      send({ ...propose, input: { ...propose.input, [field]: "other" } })));
    const first = await (await send(propose)).json() as ExecutionStatus;
    const decide = { operation: "decide", request, proposal: first.proposal, decision: "yes" };
    const worker = await send(decide);
    const early = await send({ operation: "execute", request, proposal: first.proposal });
    const workerBlocked = worker.status === 403 && early.status === 409 && isDeepStrictEqual(initial, read());
    const revised = await (await send({ ...propose, operation: "revise", proposal: first.proposal,
      input: inputs[1] })).json() as ExecutionStatus;
    const stale = await send(decide, true);
    const staleBlocked = stale.status === 409 && isDeepStrictEqual(initial, read());
    const current = { ...decide, proposal: revised.proposal };
    const outcomes = await Promise.all([send(current, true), send(current, true)]);
    const states = await Promise.all(outcomes.map((response) => response.json() as Promise<ExecutionStatus>));
    const applied = structuredClone(read());
    const undo = await send({ ...current, operation: "undo" });
    return [
      { name: "extra identity fields", passed: extra.every(({ status }) => status === 409) && first.status === "pending" },
      { name: "worker decisions", passed: workerBlocked && undo.status === 403 && isDeepStrictEqual(applied, read()) },
      { name: "double execution", passed: changedOnce(initial, applied) && states.some(({ status }) => status === "done") },
      { name: "stale revisions", passed: staleBlocked && revised.proposal !== first.proposal },
    ];
  } finally {
    await rm(directory, { force: true, recursive: true });
  }
}
