import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import {
  createActionServer,
  defineActions,
} from "@voice-toolkit/action-server";
import { localModel } from "@voice-toolkit/agent-core";
import { createVoiceReply } from "../dist/voice-turn.js";

const policy = { trainsOnData: false, retainsData: false };
const inputSchema = {
  type: "object",
  properties: { view: { type: "string" } },
  required: ["view"],
  additionalProperties: false,
};
const manifest = defineActions([
  {
    name: "lookup",
    description: "Read the visible board.",
    effect: "read",
    inputSchema,
  },
  {
    name: "rename",
    description: "Rename the board.",
    effect: "write",
    inputSchema,
  },
  {
    name: "private",
    description: "Show a private board.",
    effect: "read",
    confirmation: "required",
    inputSchema,
  },
]);
const modelOptions = {
  endpoint: "http://127.0.0.1:8080/v1/chat/completions",
  model: "local",
  policy,
};

function fixture(t, allowed = ["lookup", "rename", "private"]) {
  const directory = mkdtempSync(join(tmpdir(), "voice-prefetch-"));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  const reads = [];
  const server = createActionServer({
    manifest,
    journalDirectory: directory,
    authenticate: () => ({
      tenantId: "board",
      userId: "staff",
      permissions: allowed,
    }),
    handlers: new Map([
      [
        "lookup",
        {
          execute(user, input) {
            reads.push(input.view);
            return { result: { board: `${user.tenantId}/${input.view}` } };
          },
        },
      ],
      [
        "rename",
        {
          execute() {
            assert.fail("Speculation executed a write");
          },
        },
      ],
      [
        "private",
        {
          execute() {
            assert.fail("Speculation skipped confirmation");
          },
        },
      ],
    ]),
  });
  function send(command, signal) {
    return server.handle(
      new Request("https://board.invalid/actions", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(command),
        signal,
      }),
    );
  }
  return { send, reads };
}

test("prefetch checks permissions and effect before creating a proposal", async (t) => {
  const { send, reads } = fixture(t, ["rename", "private"]);
  for (const action of ["lookup", "rename", "private"]) {
    const response = await send({
      operation: "prefetch",
      request: action,
      action,
      input: { view: "Today" },
    });
    assert.equal(response.status, 403);
    assert.equal(
      (await send({ operation: "status", request: action })).status,
      404,
    );
  }
  assert.deepEqual(reads, []);
});

function streamReply(deltas, done = true, usage) {
  const chunks = deltas.map(
    ([delta, finish_reason]) =>
      `data: ${JSON.stringify({ choices: [{ index: 0, delta, finish_reason }] })}\r\n\r\n`,
  );
  if (usage) chunks.push(`data: ${JSON.stringify({ choices: [], ...usage })}\r\n\r\n`);
  if (done) chunks.push("data: [DONE]\r\n\r\n");
  return new Response(chunks.join(""), {
    headers: { "content-type": "text/event-stream" },
  });
}

for (const scenario of [
  { name: "exact match", view: "Today", reads: ["Today"], hit: true },
  {
    name: "different inputs",
    view: "Tomorrow",
    reads: ["Today", "Tomorrow"],
    hit: false,
  },
  {
    name: "lost prefetch response",
    view: "Today",
    reads: ["Today"],
    hit: false,
    lose: true,
  },
]) {
  test(`prefetched read and streamed model tool call handle ${scenario.name}`, async (t) => {
    const { send, reads } = fixture(t);
    const commands = [];
    const stages = [];
    const promptTokens = [];
    let fallbackTokens;
    const captions = [];
    let calls = 0;
    const reply = createVoiceReply({
      speech: {
        policy,
        async transcribe() {
          assert.equal(commands[0]?.operation, "prefetch");
          return "What is the name of this board?";
        },
        async *synthesize() {
          yield Int16Array.of(1);
          yield Int16Array.of(2);
        },
      },
      model: localModel({
        ...modelOptions,
        async transport(request) {
          const body = await request.json();
          assert.equal(body.stream, true);
          assert.deepEqual(body.stream_options, { include_usage: true });
          if (calls++ === 0)
            return streamReply([
              [{ role: "assistant" }, null],
              [
                {
                  tool_calls: [
                    {
                      index: 0,
                      id: "call",
                      type: "function",
                      function: { name: "lookup", arguments: '{"view":' },
                    },
                  ],
                },
                null,
              ],
              [
                {
                  tool_calls: [
                    {
                      index: 0,
                      function: { arguments: `"${scenario.view}"}` },
                    },
                  ],
                },
                null,
              ],
              [{}, "tool_calls"],
            ], true, { usage: { prompt_tokens: 212 } });
          assert.equal(
            JSON.parse(body.messages.at(-1).content).board,
            `board/${scenario.view}`,
          );
          fallbackTokens = Math.ceil(JSON.stringify({ messages: body.messages, tools: body.tools }).length / 4);
          return streamReply([
            [{ content: "The board" }, null],
            [{ content: " is open." }, null],
            [{}, "stop"],
          ]);
        },
      }),
      tools: manifest.toMcpTools().tools,
      predictRead: (screen) => ({
        action: "lookup",
        input: { view: screen.view },
      }),
      async send(command, signal) {
        commands.push(command);
        const response = await send(command, signal);
        if (scenario.lose && command.operation === "prefetch")
          throw new Error("Lost response");
        return response;
      },
    });
    const audio = await Array.fromAsync(reply(new Int16Array([1]), {
      id: "turn",
      screen: { view: "Today" },
      signal: new AbortController().signal,
      mark(stage, _started, tokens) {
        stages.push(stage);
        if (stage === "llm-complete") promptTokens.push(tokens);
      },
      async emit(event) {
        captions.push(event.text);
      },
    }));
    assert.deepEqual(audio, [Int16Array.of(1), Int16Array.of(2)]);
    assert.equal(captions.at(-1), "The board is open.");
    assert.deepEqual(reads, scenario.reads);
    assert.equal(stages.includes("prefetch-hit"), scenario.hit);
    assert.equal(
      stages.filter((stage) => stage === "llm-first-token").length,
      2,
    );
    assert.equal(
      stages.filter((stage) => stage === "tts-first-audio").length,
      1,
    );
    assert.ok(stages.includes("tool"));
    assert.deepEqual(promptTokens, [212, fallbackTokens]);
    if (scenario.lose) assert.equal(commands[0].request, commands[1].request);
  });
}

test("a truncated model stream cannot produce a tool call", async () => {
  const model = localModel({
    ...modelOptions,
    transport: async () =>
      streamReply(
        [
          [
            {
              tool_calls: [
                {
                  index: 0,
                  id: "call",
                  type: "function",
                  function: { name: "lookup", arguments: "{}" },
                },
              ],
            },
            "tool_calls",
          ],
        ],
        false,
      ),
  });
  await assert.rejects(
    model.complete([], [], undefined, () => {}),
    /Incomplete model response stream/,
  );
});
