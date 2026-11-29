# Declare and run host actions

Use `defineActions` in the host backend to declare the tasks a model can propose.
Each action has a unique name, a description, an input schema and an effect.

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

Send JSON such as `{"operation":"propose","request":"r1","action":"renameItem","input":{"itemId":"42","newName":"Desk lamp"}}`. Display the returned action and input. Mount `server.handleUser` behind the host’s trusted interaction route with its session and CSRF checks. Restrict that route to the user interaction channel. After an explicit yes or no, send `decide` there with the request key, displayed proposal ID and decision. A confirmed `undo` uses the same fields and requires yes.

Use `revise` with the current proposal ID, action and new input to get a fresh prompt. An ordinary read uses `execute` with the proposal ID. The worker can send `prefetch` with the fields of `propose` to execute an authorized read whose confirmation policy is `"none"`. Reuse the request key on retries. `status` and `audit` take the operation and request key. Check the returned execution and undo states for the host outcome.

Each authenticated tenant/user pair has its own SQLite file. Preserve it across restarts. For existing dedicated journals, migrate each closed file to the hex SHA-256 of UTF-8 `JSON.stringify([tenantId, userId])` with a `.sqlite` suffix before accepting retries. The low-level `openActionExecutor` API remains available for trusted host code and recovery after worker loss.

Inside a permitted read handler, call `resolveName(query, visibleRecords)` with the user's authorized rows. Keep ambiguous choices in display order for that user, tenant and prompt. Call `selectRecord(reply, choices, currentVisibleRecords)` for “the second one.” Call `resolveDateTime(date, time, tenantZone, now)` with the authenticated tenant’s configured zone. Dates accept ISO dates, today, tomorrow or the next occurrence of a named weekday. Times accept AM/PM, 24-hour clock times with minutes, noon or midnight. Ask for clarification on unresolved results, including skipped or repeated local times. Use the resolved record ID and UTC instant in the proposal for confirmation.
