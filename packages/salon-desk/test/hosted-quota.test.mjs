import assert from "node:assert/strict";
import { test } from "node:test";
import { createHostedQuota } from "../demo/hosted-quota.mjs";

test("Groq response headers gate new calls for their own reset windows", async () => {
  let time = 0;
  const quota = createHostedQuota(() => time);
  const send = quota.groq(async () => new Response("recorded", { headers: {
    "x-ratelimit-remaining-requests": "8", "x-ratelimit-reset-requests": "1h2m3.25s",
    "x-ratelimit-remaining-tokens": "400", "x-ratelimit-reset-tokens": "2s",
  } }));
  assert.equal(await (await send()).text(), "recorded");
  assert.equal(quota.status(), "low");
  await assert.rejects(send, /quota/i);
  time += 2_001;
  assert.equal(quota.status(), undefined);
  const limited = quota.groq(async () => new Response(null, { status: 429, headers: { "retry-after": "4" } }));
  assert.equal((await limited()).status, 429);
  assert.equal(quota.status(), "exhausted");
  time += 4_001;
  assert.equal(quota.status(), undefined);
});
