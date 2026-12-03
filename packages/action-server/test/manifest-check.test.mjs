import assert from "node:assert/strict";
import { test } from "node:test";
import { checkManifest, defineActions, runSafetyChecks } from "../dist/index.js";

test("the manifest check identifies unsafe inputs and missing write safeguards", () => {
  const manifest = defineActions([
    {
      name: "remove",
      effect: "destructive",
      description: "Remove a fixture record",
      inputSchema: {
        type: "object",
        additionalProperties: false,
        properties: {
          note: { type: "string" },
          items: {
            type: "array",
            items: {
              type: "object",
              additionalProperties: false,
              properties: {
                tenant_id: { type: "string", maxLength: 32 },
                userId: { type: "string", maxLength: 32 },
                clientId: { type: "string", maxLength: 32 },
              },
            },
          },
        },
      },
    },
    {
      name: "update",
      effect: "write",
      description: "Update a fixture record",
      inputSchema: { type: "object", additionalProperties: false },
    },
  ]);
  assert.deepEqual(
    checkManifest(manifest, new Map([["remove", { execute() {} }]])).map(
      ({ severity, code, action, path }) => [severity, code, action, path],
    ),
    [
      ["warning", "unbounded-string", "remove", "/properties/note"],
      ["warning", "unbounded-array", "remove", "/properties/items"],
      ["error", "identity-input", "remove", "/properties/items/items/properties/tenant_id"],
      ["error", "identity-input", "remove", "/properties/items/items/properties/userId"],
      ["warning", "missing-undo", "remove", undefined],
      ["warning", "missing-prepare", "remove", undefined],
      ["error", "missing-handler", "update", undefined],
      ["warning", "missing-prepare", "update", undefined],
    ],
  );
});

test("the safety pack proves the worker and trusted routes enforce their boundaries", async () => {
  assert.deepEqual(await runSafetyChecks(), [
    { name: "extra identity fields", passed: true },
    { name: "worker decisions", passed: true },
    { name: "double execution", passed: true },
    { name: "stale revisions", passed: true },
  ]);
});
