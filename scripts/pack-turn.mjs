import assert from "node:assert/strict";
import { mkdtemp, readdir, rm } from "node:fs/promises";
import { join } from "node:path";
import { localModel, runTextTurn } from "@micfoundry/agent-core";
import { createVoiceClient } from "@micfoundry/browser-sdk";
import { createSalonHost, openSalonData } from "./salon/index.js";
import replies from "./replies.json" with { type: "json" };

assert.equal(typeof createVoiceClient, "function");
const directory = await mkdtemp("journal-");
const data = openSalonData();
try {
  const tenantId = "maple";
  const { id: staffId } = data.staff(tenantId).find(({ role }) => role === "front-desk");
  const host = createSalonHost({ data, journalDirectory: join(process.cwd(), directory), signedIn: { tenantId, staffId } });
  let calls = 0;
  const model = localModel({
    endpoint: "http://127.0.0.1/v1/chat/completions",
    model: "recorded",
    policy: { trainsOnData: false, retainsData: false },
    async transport(request) {
      const { messages } = await request.json();
      const next = replies.move[calls++];
      if (next.call) return Response.json({ choices: [{
        finish_reason: "tool_calls",
        message: { role: "assistant", tool_calls: [{
          type: "function", id: "recorded",
          function: { name: next.call, arguments: JSON.stringify(next.input) },
        }] },
      }] });
      assert.match(messages.at(-1).content, /Priya Sharma/);
      assert.match(messages.at(-1).content, /Priya Patel/);
      return Response.json({ choices: [{ finish_reason: "stop", message: { role: "assistant", content: next.text } }] });
    },
  });
  const reply = await runTextTurn({
    model, turnId: "packed-turn",
    conversation: [{ role: "user", content: "Move Priya's 3 PM to 4" }],
    tools: host.tools,
    send: (command) => host.handle(new Request("http://salon.local/action", {
      method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(command),
    })),
  });
  assert.equal(calls, 2);
  assert.equal(reply.kind, "reply");
  assert.equal(reply.text, "Did you mean Priya Sharma or Priya Patel?");
  assert.ok((await readdir(directory)).some((file) => file.endsWith(".sqlite")));
  console.log("The installed tarballs completed a recorded text turn against the salon store and SQLite journal.");
} finally {
  data.close();
  await rm(directory, { recursive: true, force: true, maxRetries: 5 });
}
