import assert from "node:assert/strict";
import { writeFile } from "node:fs/promises";
import { createClips } from "../bench/voice.mjs";
import { click, connectSample, launch, openChrome, startUtterance, waitFor } from "../bench/chrome.mjs";
import { formatSalonSpeech, salonLexicon } from "../../packages/salon-desk/demo/pronunciation.mjs";

const utterances = [
  { id: "move", text: "Move Priya's appointment from three in the afternoon to four in the afternoon." },
  { id: "sharma", text: "Priya Sharma." },
  { id: "yes", text: "Yes." },
];
const clips = await createClips(utterances.map(({ id, text }) => ({ id, text: formatSalonSpeech(text) })), {
  lexicon: await salonLexicon(),
});
let url;
const demo = launch("pwsh", ["-NoProfile", "-File", "bench/windows.ps1", "-SalonDemo"], (line) => {
  if (line.startsWith("Open http://127.0.0.1:7870/")) url = line.slice(5).trim();
});
const rows = [];
let page;
try {
  await waitFor(() => { demo.check(); return url; }, "local salon demo", 180_000);
  const response = await fetch(new URL("board", url), { redirect: "manual" });
  assert.equal(response.status, 302);
  const board = await fetch(response.headers.get("location"));
  assert.ok(board.ok && (await board.text()).includes("Sample board"));
  page = await openChrome(url, undefined, {
    prepare: ({ call }) => call("Emulation.setDeviceMetricsOverride", {
      width: 1440, height: 900, deviceScaleFactor: 1, mobile: false,
    }),
    ready: () => document.querySelector("#intro")?.open,
  });
  await click(page, "#skip-intro");
  await click(page, "#toggle-timeline");
  await connectSample(page, "Ready for you");
  const view = () => page.evaluate(() => ({
    status: document.querySelector("#orb").dataset.state,
    caption: document.querySelector("#assistant-caption").textContent,
    heard: document.querySelector("#user-caption").textContent,
    ghost: document.querySelector("[data-ghost]")?.dataset.start,
    before: document.querySelector("[data-booking=a05]")?.dataset.start,
    undo: !document.querySelector("#undo-toast").hidden,
    audit: Array.from(document.querySelector("#timeline").children, (row) => row.textContent),
    decodedAudio: window.voiceBench.firstAudio !== null,
    movedWithGlide: document.querySelector("[data-booking=a05]")?.getAnimations().some((animation) =>
      animation.effect.getKeyframes().some((frame) => frame.transform?.startsWith("translate"))),
  }));
  async function say(id, status) {
    await startUtterance(page, clips.get(id).base64);
    return waitFor(async () => {
      const observed = await view();
      return observed.status === status ? observed : undefined;
    }, `${id} to reach ${status}`, 55_000);
  }
  async function propose() {
    const question = await say("move", "idle");
    assert.match(question.caption, /Sharma/i);
    assert.match(question.caption, /Patel/i);
    assert.ok(question.decodedAudio);
    const proposal = await say("sharma", "waiting");
    assert.equal(proposal.ghost, "960");
    assert.equal(proposal.before, "900");
    assert.match(proposal.caption, /4 PM/i);
    assert.ok(proposal.decodedAudio);
  }
  async function reset() {
    await click(page, "#reset");
    await click(page, "#reset-confirm");
    await waitFor(async () => (await view()).before === "900", "seeded diary");
    await waitFor(() => page.evaluate(() => !document.querySelector("#connect").disabled), "new session");
    await connectSample(page, "Ready for you");
  }
  for (const decision of ["voice", "tap", "decline"]) {
    if (decision !== "voice") await reset();
    await propose();
    let animation;
    if (decision === "voice") {
      animation = waitFor(async () => (await view()).movedWithGlide, "calendar glide");
      await say("yes", "idle");
    } else await click(page, decision === "tap" ? "#confirm" : "#decline");
    if (animation) assert.equal(await animation, true);
    const observed = await waitFor(async () => {
      const state = await view();
      return state.audit.some((row) => row === (decision === "decline" ? "Declinedtap" : `Confirmed${decision}`)) ? state : undefined;
    }, "recorded decision");
    assert.equal(observed.before, decision === "decline" ? "900" : "960");
    assert.equal(observed.undo, decision !== "decline");
    assert.equal(observed.ghost, undefined);
    assert.equal(observed.audit.filter((row) => row.startsWith("Executed once")).length, decision === "decline" ? 0 : 1);
    rows.push({ decision, passed: true, ghost: true, changed: decision !== "decline", undoToast: observed.undo, ...(animation && { glide: true }) });
    console.log(`Live ${decision} passed`);
  }
} finally {
  page?.close();
  demo.close();
  await writeFile(".notes/shots/s16-live-results.json", JSON.stringify({ runs: rows }, null, 2));
}
