import assert from "node:assert/strict";
import { test } from "node:test";
import { checkManifest, runSafetyChecks } from "../../action-server/dist/index.js";
import { openVoiceCheck } from "../demo/voice-check.mjs";

test("the salon manifest is safe and the route pack changes the real practice booking exactly once", async (t) => {
  const { manifest, handlers, safetyFixture, close } = openVoiceCheck();
  t.after(close);
  assert.deepEqual(checkManifest(manifest, handlers), []);
  assert.equal(safetyFixture.read().version, 1);
  const checks = await runSafetyChecks(safetyFixture);
  assert.equal(checks.length, 4);
  assert.ok(checks.every(({ passed }) => passed));
  assert.equal(safetyFixture.read().version, 2);
  assert.equal(safetyFixture.read().startsAt, "2026-12-07T21:15:00.000Z");
});
