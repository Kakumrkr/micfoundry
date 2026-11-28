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

inventory.checkProposal("renameItem", { itemId: "42", newName: "Desk lamp" });
// { effect: "write", confirmation: "required" }

const { tools } = inventory.toMcpTools();
```

| Effect | Meaning | Confirmation |
| --- | --- | --- |
| `read` | Looks up records | Defaults to `"none"`. Set `confirmation: "required"` for a sensitive read. |
| `write` | Creates or updates records | Always required |
| `destructive` | Removes records or causes a destructive change | Always required |

Declare the arguments as a self-contained JSON Schema (draft 2020-12) with an object at the root and `additionalProperties: false`. Ajv checks the declaration at registration and checks decoded JSON arguments on each proposal. Unknown actions and invalid inputs throw. Take identity and tenant from the authenticated host session.

`toMcpTools()` produces a `tools/list` result for Model Context Protocol (MCP) clients. The host owns the confirmation policy. [MCP tools specification](https://modelcontextprotocol.io/specification/2025-11-25/server/tools)

## Execute a proposal

Open a durable SQLite file dedicated to one authenticated user in one tenant. The host chooses the file, supplies permission-checked handlers and retains the same request key across retries. Each handler receives the checked input and request key. It returns a JSON `result` and optionally `undoData` for its `undo(input, undoData, request)` handler. Use a versioned receipt if undo must detect intervening edits.

```ts
import { openActionExecutor } from "@voice-toolkit/action-server";

const host = openActionExecutor(journalPath, inventory, handlers);
const p = host.propose(requestKey, "renameItem", { itemId: "42", newName: "Desk lamp" });
// Show p.action and p.input. Retain p.proposal with that specific prompt.
await host.decide(p.request, p.proposal, userDecision); // "yes" or "no"
const state = host.status(p.request);
const history = host.audit(p.request);
```

Wire decisions only to trusted user input. A correction uses `revise(request, proposal, action, input)` and returns a fresh prompt ID. An ordinary read can use `execute(request, proposal)`. A confirmed undo uses `undo(request, proposal, "yes")` within 30 seconds of completion by default. Pass a different window in milliseconds as the fourth argument to `openActionExecutor`.

The journal commits each claim and audit event before invoking the host. A duplicate returns the recorded status. `ActionNotAppliedError` records a definite failure. Other handler errors record an unknown outcome. After confirming an interrupted worker has stopped, call `markInterrupted(request, proposal)` and reconcile the host record before proposing further work. Keep the journal for the lifetime of retryable requests. Close it with `host.close()` after active handlers finish.
