import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import * as agent from "../../agent-core/dist/index.js";
import { createVoiceReply } from "../../agent-core/dist/voice-turn.js";
import { createSalonHost, openSalonData } from "../dist/index.js";
import recording from "./conversation-replies.json" with { type: "json" };

const policy = { trainsOnData: false, retainsData: false };
const context =
  "Maple Street Salon. Today is Monday, December 7, 2026. Signed in as Morgan Diaz.";
const endpoint = process.env.SALON_EVAL_ENDPOINT;

function session(t, live, budgetTokens = 6_000) {
  const journalDirectory = mkdtempSync(join(tmpdir(), "salon-conversation-"));
  const data = openSalonData();
  t.after(() => {
    data.close();
    rmSync(journalDirectory, { recursive: true, force: true });
  });
  const host = createSalonHost({
    data,
    journalDirectory,
    signedIn: { tenantId: "maple", staffId: "s1" },
  });
  const conversation = agent.createConversation({ budgetTokens });
  let spoken;
  let replies;
  const calls = [];
  const results = [];
  const prompts = [];
  const model = agent.localModel({
    endpoint: endpoint ?? "http://127.0.0.1:8080/v1/chat/completions",
    model: "local-qwen",
    policy,
    ...(!live && {
      async transport(request) {
        const { messages } = await request.json();
        prompts.push(messages);
        const next = replies.shift();
        assert.ok(next, "Unexpected model request");
        const output = next.call
          ? {
              tool_calls: [
                {
                  type: "function",
                  id: `call-${prompts.length}`,
                  function: {
                    name: next.call,
                    arguments: JSON.stringify(next.input),
                  },
                },
              ],
            }
          : { content: next.text };
        return Response.json({
          usage: { prompt_tokens: 500 + prompts.length },
          choices: [
            {
              finish_reason: next.call ? "tool_calls" : "stop",
              message: { role: "assistant", ...output },
            },
          ],
        });
      },
    }),
  });
  const reply = createVoiceReply({
    context,
    model,
    tools: host.tools,
    async send(command, signal) {
      assert.ok(
        ["propose", "execute", "prefetch", "status"].includes(
          command.operation,
        ),
      );
      if (command.operation === "propose")
        calls.push([command.action, command.input]);
      const response = await host.handle(
        new Request("https://salon.invalid/actions", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify(command),
          signal,
        }),
      );
      if (response.ok) results.push(await response.clone().json());
      return response;
    },
    speech: {
      policy,
      async transcribe() {
        assert.ok(spoken, "Typed turns must bypass transcription");
        return spoken;
      },
      async *synthesize() {
        yield Int16Array.of(1);
      },
    },
  });
  let id = 0;
  return {
    calls,
    results,
    prompts,
    data,
    conversation,
    async turn(text, recorded, typed = true) {
      spoken = typed ? undefined : text;
      replies = [...recorded];
      const events = [];
      const promptTokens = [];
      const firstCall = calls.length;
      const firstResult = results.length;
      await Array.fromAsync(reply(typed ? new Int16Array() : Int16Array.of(300), {
        id: `turn-${++id}`,
        screen: {},
        conversation,
        ...(typed && { text }),
        signal: new AbortController().signal,
        mark(stage, _started, tokens) {
          if (stage === "llm-complete") promptTokens.push(tokens);
        },
        async emit(event) {
          events.push(event);
        },
        invokeUi() {
          assert.fail("Unexpected UI action");
        },
      }));
      if (!live) assert.equal(replies.length, 0);
      assert.equal(
        events.find((e) => e.type === "caption" && e.role === "user")?.text,
        text.trim(),
      );
      assert.ok(
        promptTokens.length &&
          promptTokens.every(
            (tokens) => Number.isSafeInteger(tokens) && tokens > 0,
          ),
      );
      return {
        calls: calls.slice(firstCall),
        results: results.slice(firstResult),
        answer: events.find(
          (e) => e.type === "caption" && e.role === "assistant",
        )?.text,
        card: events.find((e) => e.type === "confirmation")?.confirmation,
        promptTokens,
      };
    },
  };
}

async function scenario(t, live, typed) {
  const page = session(t, live);
  const before = page.data.snapshot("maple");
  const turns = [];
  for (const [i, text] of recording.utterances.entries())
    turns.push(await page.turn(text, recording.turns[i], typed));
  const [which, move, conflict, tomorrow, cancel] = turns;
  assert.match(which.answer, /Sharma.*Patel|Patel.*Sharma/is);
  assert.match(which.answer, /\b(?:which|did you mean)\b[^?]*\?/i);
  assert.equal(which.card, undefined);
  assert.equal(move.card.input.appointmentId, "a05");
  assert.equal(move.card.input.startsAt, "2026-12-07T21:00:00.000Z");
  assert.equal(
    move.answer,
    "Move Priya Sharma's 3 PM haircut with Alex Rivera to 4 PM today?",
  );
  assert.equal(conflict.card, undefined);
  assert.match(conflict.answer, /Chen Wei/i);
  assert.match(conflict.answer, /4[.:]15|four fifteen/i);
  assert.ok(
    page.results.some(({ clarify }) =>
      /Chen Wei.*5 PM.*4:15 PM is available/.test(clarify?.question),
    ),
  );
  assert.match(tomorrow.answer, /Priya Sharma.*haircut.*tomorrow/i);
  if (tomorrow.card) {
    assert.equal(tomorrow.card.input.appointmentId, "a05");
    assert.match(tomorrow.card.input.startsAt, /^2026-12-08T/);
  } else {
    assert.ok(
      tomorrow.calls.some(
        ([action, input]) =>
          action === "findOpenSlots" && /^haircut$/i.test(input.serviceName),
      ),
    );
    assert.ok(
      tomorrow.results.some(({ result }) =>
        result?.slots?.some(({ startsAt }) =>
          startsAt.startsWith("2026-12-08T"),
        ),
      ),
    );
  }
  assert.ok(
    cancel.card,
    `Expected a Friday cancellation proposal: ${cancel.answer}`,
  );
  assert.equal(cancel.card.input.appointmentId, "a22");
  assert.match(cancel.answer, /Priya Sharma.*color.*Friday/i);
  assert.deepEqual(page.data.snapshot("maple"), before);
  return page;
}

test("recorded typed and spoken follow-ups ground the same salon actions", async (t) => {
  const typed = await scenario(t, false, true);
  const spoken = await scenario(t, false, false);
  assert.deepEqual(typed.calls, spoken.calls);
  assert.deepEqual(
    typed.calls,
    recording.turns
      .flat()
      .filter(({ call }) => call)
      .map(({ call, input }) => [call, input]),
  );
  const sharmaPrompt = typed.prompts[2];
  assert.match(sharmaPrompt[0].content, /Maple Street Salon.*Morgan Diaz/);
  assert.deepEqual(
    JSON.parse(
      sharmaPrompt.find(({ role }) => role === "tool").content,
    ).rows.map(({ id }) => id),
    ["a05", "a09"],
  );
  assert.equal(
    sharmaPrompt.find(({ role }) => role === "tool").tool_call_id,
    sharmaPrompt.find((m) => m.tool_calls).tool_calls[0].id,
  );
});

test("a fresh page conversation does not receive prior messages, choices or proposals", async (t) => {
  const prior = session(t, false);
  for (const i of [0, 1])
    await prior.turn(recording.utterances[i], recording.turns[i]);
  assert.ok(prior.conversation.messages.length > 2);
  const fresh = session(t, false);
  assert.deepEqual(fresh.conversation.messages, []);
  const result = await fresh.turn("Sharma", recording.fresh);
  assert.deepEqual(result.promptTokens, [501]);
  assert.equal(result.card, undefined);
  assert.deepEqual(fresh.calls, []);
  assert.deepEqual(
    fresh.prompts[0].map(({ role }) => role),
    ["system", "user"],
  );
  assert.doesNotMatch(fresh.prompts[0][0].content, /Priya|a05/);
  prior.conversation.clear();
  assert.deepEqual(prior.conversation.messages, []);
  assert.deepEqual(prior.conversation.references, {});
  const disconnected = await prior.turn("Sharma", recording.fresh);
  assert.equal(disconnected.card, undefined);
  assert.deepEqual(disconnected.results, []);
  assert.deepEqual(prior.prompts.at(-1), fresh.prompts[0]);
});

test("prompt budgets drop whole exchanges while keeping choices and the pending proposal", async (t) => {
  const page = session(t, false, 2_500);
  for (const i of [0, 1])
    await page.turn(recording.utterances[i], recording.turns[i]);
  for (let i = 0; i < 2; i++)
    await page.turn(
      `Extra question ${i}: ${"word ".repeat(500)}`,
      recording.fresh,
    );
  assert.ok(
    page.conversation.messages.every(
      ({ content }) => !content?.includes(recording.utterances[0]),
    ),
  );
  for (let i = 0; i < 4; i++)
    await page.turn(
      `Extra question ${i}: ${"word ".repeat(500)}`,
      recording.fresh,
    );
  await page.turn("What were we discussing?", recording.fresh);
  const prompt = page.prompts.at(-1);
  assert.doesNotMatch(
    JSON.stringify(prompt.slice(1)),
    /Move Priya|Sharma's 3 PM/,
  );
  assert.match(prompt[0].content, /a09/);
  assert.match(prompt[0].content, /2026-12-07T21:00:00.000Z/);
  for (const messages of page.prompts)
    for (const [i, message] of messages.entries()) {
      if (message.role === "tool")
        assert.equal(messages[i - 1].tool_calls[0].id, message.tool_call_id);
      if (message.tool_calls)
        assert.equal(messages[i + 1].tool_call_id, message.tool_calls[0].id);
    }
});

if (endpoint)
  test("local Qwen resolves the salon follow-ups with the same typed and spoken actions", async (t) => {
    const typed = await scenario(t, true, true);
    const spoken = await scenario(t, true, false);
    assert.deepEqual(typed.calls, spoken.calls);
    const fresh = session(t, true);
    const result = await fresh.turn("Sharma", recording.fresh);
    assert.equal(result.card, undefined);
    assert.ok(fresh.calls.every(([action]) => action !== "moveAppointment"));
  });
