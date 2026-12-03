import assert from "node:assert/strict";
import { test } from "node:test";
import { createBoardTurnModel } from "../test-support/board-model.mjs";
import { createDemoHost, uiTools } from "../demo/host.mjs";
import { runTextTurn } from "../dist/index.js";
import replies from "./board-model-replies.json" with { type: "json" };

function board(t, text, captured, invoke = assert.fail, view = "Today") {
  const host = createDemoHost({ base: "https://board.invalid", access: "test-access" });
  t.after(host.close);
  const prompts = [];
  const stages = [];
  const model = {
    policy: { trainsOnData: false, retainsData: false },
    async complete(_messages, tools) {
      prompts.push(tools.map(({ name }) => name));
      return { text: tools.length ? "The full model handled the request." : captured };
    },
  };
  return {
    host,
    prompts,
    stages,
    outcome: runTextTurn({
      turnId: "board-turn",
      conversation: [{ role: "user", content: text }],
      screen: { view },
      model: createBoardTurnModel(model, () => text, view),
      tools: host.tools,
      ui: { tools: uiTools, invoke },
      send: host.send,
      mark: (stage) => stages.push(stage),
    }),
  };
}

test("the compact board model reads real tool results and the app writes the reply", async (t) => {
  const { outcome, prompts, stages } = board(t, "What do you call the current board?", replies.read, assert.fail, "Tomorrow");
  const result = await outcome;
  assert.equal(result.kind, "reply");
  assert.equal(result.text, "The board is called Front desk.");
  assert.deepEqual(prompts, [[]]);
  assert.equal(stages.filter((stage) => stage === "llm-complete").length, 1);
  assert.deepEqual(JSON.parse(result.messages[1].content), { label: "Front desk", view: "Tomorrow" });
});

test("the compact board model proposes the exact rename through the trusted host", async (t) => {
  const { host, outcome, prompts } = board(t, "Change this board’s title to North Reception.", replies.rename);
  const result = await outcome;
  assert.equal(result.kind, "confirmation");
  assert.equal(result.state.input.label, "North Reception");
  assert.equal(result.state.readBack, 'Rename the board to "North Reception"?');
  assert.equal(host.label, "Front desk");
  assert.deepEqual(prompts, [[]]);
});

test("the app speaks an acknowledged view and sends a failed view to the full model", async (t) => {
  for (const ok of [true, false]) {
    const { outcome, prompts } = board(t, "Switch to the day after today.", replies.view, async (name, input) => {
      assert.equal(name, "showView");
      assert.deepEqual(input, { view: "Tomorrow" });
      return ok ? { ok: true, value: { view: "Tomorrow" } } : { ok: false };
    });
    assert.equal((await outcome).text, ok ? "Showing tomorrow now." : "The full model handled the request.");
    assert.equal(prompts.length, ok ? 1 : 2);
  }
});

test("compound, context-dependent and malformed selections use the full model tool loop", async (t) => {
  for (const [text, recorded, usesCompact] of [
    ["Tell me the board name then show tomorrow.", replies.read, false],
    ["Show today or tomorrow.", replies.view, false],
    ["Tell me the board name while showing tomorrow.", replies.compound, true],
    ["Call it that.", replies.followUp, true],
    ["Change the view.", '["view", "Monday"]', true],
    ["Change the name.", '["rename", ""]', true],
  ]) {
    const { outcome, prompts } = board(t, text, recorded);
    assert.equal((await outcome).text, "The full model handled the request.");
    assert.deepEqual(prompts, [...(usesCompact ? [[]] : []), ["readBoard", "renameBoard", "showView"]]);
  }
});
