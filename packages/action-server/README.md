# Declare and run host actions

Use `defineActions` in the host backend to declare the tasks a model can propose.
Each action has a unique name, a description, an input schema and an effect. Run `checkManifest(manifest, handlers)` to inspect model arguments and write safeguards. The workspace command `pnpm voice-check <module>` also runs the route checks. [Command and module format](../../README.md#check-actions-and-replay-scenarios)

```ts
import { defineActions } from "@voice-toolkit/action-server";

const inventory = defineActions([{
  name: "renameItem",
  description: "Change the display name of an inventory item.",
  effect: "write",
  inputSchema: {
    type: "object",
    properties: {
      itemId: { type: "string", minLength: 1 },
      newName: { type: "string", minLength: 1 },
    },
    required: ["itemId", "newName"],
    additionalProperties: false,
  },
}]);

const { tools } = inventory.toMcpTools();
```

| Effect | Meaning | Confirmation |
| --- | --- | --- |
| `read` | Looks up records | Defaults to `"none"`. Set `confirmation: "required"` for a sensitive read. |
| `write` | Creates or updates records | Always required |
| `destructive` | Removes records or causes a destructive change | Always required |

Declare the arguments as a self-contained JSON Schema (draft 2020-12) with an object at the root and `additionalProperties: false`. Ajv checks the declaration at registration and checks decoded JSON arguments on each proposal. Unknown actions and invalid inputs throw. Take identity and tenant from the authenticated host session.

`toMcpTools()` produces a `tools/list` result for Model Context Protocol (MCP) clients. The host owns the confirmation policy. [MCP tools specification](https://modelcontextprotocol.io/specification/2025-11-25/server/tools)

## Mount in the host backend

```ts
import { createActionServer } from "@voice-toolkit/action-server";

const server = createActionServer({
  manifest: inventory, journalDirectory, // existing private, durable directory
  authenticate: verifyHostSession, // returns { tenantId, userId, permissions } or null
  handlers: new Map([["renameItem", {
    execute: (user, input, key) => inventoryService.renameAs(user, input, key),
    undo: (user, input, receipt, key) => inventoryService.restoreAs(user, input, receipt, key),
  }]]),
});
```

Mount `server.handle` as a Fetch-style POST handler. Authenticate each call using the host session or a verified short-lived token and return the current permitted action names. Scope all host record queries, mutations, undo receipts and downstream retry keys to that user and tenant. Handlers return `{ result, undoData? }`. Throw `ActionNotAppliedError` when the host knows no change occurred.

Send JSON such as `{"operation":"propose","request":"r1","action":"renameItem","input":{"itemId":"42","newName":"Desk lamp"}}`. Display the returned action and input. Mount `server.handleUser` behind the trusted interaction route with session and CSRF checks. Send `decide` there with the request key, displayed proposal ID and decision. A confirmed `undo` uses the same fields and requires yes. Set `spokenDecisions: true` to accept `source: "voice"` from the opted-in browser. The journal records the source and defaults to `"tap"`.

Use `revise` with the current proposal ID, action and new input to get a fresh prompt. Run an unconfirmed read with `execute` and the proposal ID, or `prefetch` with the fields of `propose`. Reuse the request key and original arguments on retries. `status` and `audit` take the operation and request key. An authenticated POST of `{"operation":"history"}` returns the latest ten completed changes this user can access, with host read-backs and undo state.

An optional synchronous `prepare(user, input)` runs after validation on new proposals and revisions. Use it to read authorized records and return `{ input, readBack, preview? }`. The host stores this canonical JSON input with the read-back and preview, returns all three in `ExecutionStatus`, and passes the canonical input to `execute`. Return `{ clarify: { question, choices? } }` to ask for missing details. The worker receives it as tool data and the request journal keeps its previous state. The low-level `openActionExecutor` hook takes just `input` because its handlers already belong to one principal.

Each authenticated tenant/user pair has its own SQLite file. Preserve it across restarts. For existing dedicated journals, migrate each closed file to the hex SHA-256 of UTF-8 `JSON.stringify([tenantId, userId])` with a `.sqlite` suffix before accepting retries. In `prepare` or a read handler, `resolveName(query, visibleRecords)` matches authorized rows, and `selectRecord(reply, offeredChoices, currentVisibleRecords)` checks replies such as “the second one.” Use `resolveDateTime(date, time, tenantZone, now)` with the authenticated tenant’s zone and ask for clarification on unresolved dates and times.
