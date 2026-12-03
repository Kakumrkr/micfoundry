import assert from "node:assert/strict";
import { readFile, readdir } from "node:fs/promises";
import { test } from "node:test";
import { localModel } from "../../agent-core/dist/index.js";
import { evaluateSalonScenario, replaySalonScenario } from "../demo/scenario-runner.mjs";
import { policy } from "../demo/recording.mjs";

const folder = new URL("./scenarios/", import.meta.url);
const files = (await readdir(folder)).filter((name) => name.endsWith(".json")).sort();
const scenarios = [];
const saved = [];
for (const name of files) {
  const recording = JSON.parse(await readFile(new URL(name, folder), "utf8"));
  if (recording.version === 1) {
    saved.push({ name, recording });
    test(`saved session: ${name}`, () => replaySalonScenario(recording));
  } else {
    scenarios.push(...recording.scenarios);
  }
}

test("the scenario pack contains at least 30 distinct salon sessions and a real export", () => {
  assert.ok(new Set(scenarios.map(({ id }) => id)).size >= 30);
  assert.ok(files.includes("saved-priya-move.json"));
});

for (const scenario of scenarios)
  test(`recorded: ${scenario.id}`, () => evaluateSalonScenario(scenario));

const endpoint = process.env.SALON_EVAL_ENDPOINT;
test("a saved session can be scored with a replacement model adapter", async () => {
  const { recording } = saved.find(({ name }) => name === "saved-priya-move.json");
  const replies = recording.turns.flatMap((turn) => turn.replies);
  await replaySalonScenario(recording, {
    model: { policy, async complete() { return replies.shift(); } },
  });
  assert.equal(replies.length, 0);
});

if (endpoint) {
  const model = localModel({ endpoint, model: "local-qwen", policy });
  for (const { name, recording } of saved) {
    test(`local Qwen replays ${name} against the same host outcomes`, () =>
      replaySalonScenario(recording, { model }));
  }
  test("local Qwen passes at least 95 percent of the salon scenario pack", async (t) => {
    let passed = 0;
    for (const scenario of scenarios) {
      try {
        await evaluateSalonScenario(scenario, model);
        passed++;
      } catch (error) {
        t.diagnostic(`${scenario.id}: ${error.message.split("\n")[0]}`);
      }
    }
    const ratio = passed / scenarios.length;
    t.diagnostic(`${passed}/${scenarios.length} passed (${(ratio * 100).toFixed(1)}%)`);
    assert.ok(ratio >= 0.95, `Local Qwen passed ${passed}/${scenarios.length}`);
  });
}
