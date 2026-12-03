import assert from "node:assert/strict";
import { test } from "node:test";
import { openAiCompatibleModel } from "../dist/index.js";
import replies from "./openai-compatible-replies.json" with { type: "json" };

const options = {
  baseUrl: "https://provider.example/api/v1/",
  apiKey: "test-key",
  model: "test-model",
  policy: { trainsOnData: false, retainsData: false },
};

test("an OpenAI-compatible provider requires an explicit never-train and retention policy", () => {
  for (const policy of [undefined, {}, { trainsOnData: true, retainsData: false }, { trainsOnData: false }]) {
    assert.throws(() => openAiCompatibleModel({ ...options, policy }), /never-train/);
  }
  for (const baseUrl of ["http://provider.example/v1", "https://a:b@provider.example/v1", "https://provider.example/v1?key=x"]) {
    assert.throws(() => openAiCompatibleModel({ ...options, baseUrl }), /base URL/);
  }
  assert.doesNotThrow(() => openAiCompatibleModel({ ...options, baseUrl: "http://127.0.0.1:8080/v1" }));
});

test("an OpenAI-compatible provider uses its own model, base URL and API key", async () => {
  const messages = [{ role: "user", content: "Ready?" }];
  for (const baseUrl of [options.baseUrl, options.baseUrl.slice(0, -1)]) {
    const model = openAiCompatibleModel({
      ...options, baseUrl,
      async transport(request) {
        assert.equal(request.url, "https://provider.example/api/v1/chat/completions");
        assert.equal(request.redirect, "error");
        assert.equal(request.headers.get("authorization"), "Bearer test-key");
        assert.deepEqual(await request.json(), {
          model: "test-model", messages, temperature: 0, parallel_tool_calls: false, tools: [],
        });
        return Response.json(replies.text);
      },
    });
    assert.deepEqual(model.policy, options.policy);
    assert.deepEqual(await model.complete(messages, []), { text: "Ready.", promptTokens: 12 });
  }
});
