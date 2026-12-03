import {
  createActionServer,
  defineActions,
} from "@voice-toolkit/action-server";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

export const uiTools = [
  {
    name: "showView",
    description:
      "Switch the visible demo board to Today or Tomorrow. Returns which view is displayed.",
    inputSchema: {
      type: "object",
      properties: { view: { enum: ["Today", "Tomorrow"] } },
      required: ["view"],
      additionalProperties: false,
    },
  },
];

export function createDemoHost({ base, access, tenantId = "demo" }) {
  let label = "Front desk";
  const journalDirectory = mkdtempSync(join(tmpdir(), "voice-toolkit-board-"));
  const manifest = defineActions([
    {
      name: "readBoard",
      description:
        "Call when asked for the current board name, even if it came up earlier. Read the latest name using the visible Today or Tomorrow view.",
      effect: "read",
      inputSchema: {
        type: "object",
        properties: { view: { enum: ["Today", "Tomorrow"] } },
        required: ["view"],
        additionalProperties: false,
      },
    },
    {
      name: "renameBoard",
      description: "When asked to rename the demo board, propose the requested label before replying. The host asks for confirmation and applies the change.",
      effect: "write",
      inputSchema: {
        type: "object",
        properties: { label: { type: "string", minLength: 1, maxLength: 80 } },
        required: ["label"],
        additionalProperties: false,
      },
    },
  ]);
  const authorized = (headers) =>
    headers.get("authorization") === `Bearer ${access}`;
  const host = createActionServer({
    manifest,
    journalDirectory,
    authenticate: (request) =>
      authorized(request.headers)
        ? {
            tenantId,
            userId: "listener",
            permissions: ["readBoard", "renameBoard"],
          }
        : null,
    handlers: new Map([
      [
        "readBoard",
        { execute: (_user, { view }) => ({ result: { label, view } }) },
      ],
      [
        "renameBoard",
        {
          prepare(_user, input) {
            return { input, readBack: `Rename the board to "${input.label}"?` };
          },
          execute(_user, input) {
            label = input.label;
            return { result: { label } };
          },
        },
      ],
    ]),
  });
  const hostUrl = `${base}/decision`;
  return {
    close: () => rmSync(journalDirectory, { recursive: true, force: true }),
    get label() {
      return label;
    },
    tools: manifest.toMcpTools().tools,
    send: (command, signal) =>
      host.handle(
        new Request(hostUrl, {
          method: "POST",
          headers: {
            authorization: `Bearer ${access}`,
            "content-type": "application/json",
          },
          body: JSON.stringify(command),
          signal,
        }),
      ),
    async decide(req, res) {
      const headers = new Headers(req.headers);
      if (headers.get("origin") !== base || !authorized(headers))
        return res.writeHead(403).end();
      const chunks = [];
      let size = 0;
      for await (const chunk of req) {
        size += chunk.length;
        if (size > 4096) return res.writeHead(413).end();
        chunks.push(chunk);
      }
      const body = Buffer.concat(chunks);
      let decision;
      try {
        decision = JSON.parse(body);
      } catch {
        return res.writeHead(400).end();
      }
      if (decision?.operation !== "decide") return res.writeHead(400).end();
      const result = await host.handleUser(
        new Request(hostUrl, {
          method: "POST",
          headers,
          body,
        }),
      );
      return res
        .writeHead(result.status, { "content-type": "application/json" })
        .end(await result.text());
    },
  };
}
