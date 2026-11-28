# Declare host actions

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

`toMcpTools()` produces a `tools/list` result for Model Context Protocol (MCP) clients. The annotations describe effects for discovery. The host owns the confirmation policy. A required confirmation means an explicit yes to the exact proposed parameters. Session 3 will bind that yes to execution. [MCP tools specification](https://modelcontextprotocol.io/specification/2025-11-25/server/tools)
