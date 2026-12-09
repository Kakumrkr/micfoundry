import assert from "node:assert/strict";
import { click, waitFor } from "../bench/chrome.mjs";

const visible = (page, selector) => page.evaluate((value) => {
  const node = document.querySelector(value);
  return node !== null && node.getClientRects().length > 0;
}, selector);
const check = async (page, selector) => waitFor(() => visible(page, selector), selector);
const text = (page, selector) => page.evaluate((value) => document.querySelector(value)?.textContent, selector);
const at = (page, id) => page.evaluate((value) => document.querySelector(`[data-booking="${value}"]`)?.dataset.start, id);
const say = async (page, key, reply) => {
  await click(page, `[data-say="${key}"]`);
  await waitFor(async () => (await text(page, "#captions > .reply:last-child"))?.includes(reply), reply);
  await check(page, "#orb[data-state=idle], #orb[data-state=waiting]");
};

export async function flow(page, shot) {
  await check(page, "#intro[open]");
  await shot("intro");
  await click(page, "#skip-intro");
  await check(page, "#orb[data-state=idle]");
  await shot("idle");
  await click(page, "#connect");
  await check(page, "#talk:not(:disabled)");
  await page.call("Input.dispatchKeyEvent", { type: "keyDown", key: " ", code: "Space", windowsVirtualKeyCode: 32 });
  await check(page, "#orb[data-state=listening]");
  await shot("listening");
  await page.call("Input.dispatchKeyEvent", { type: "keyUp", key: " ", code: "Space", windowsVirtualKeyCode: 32 });
  await check(page, "#orb[data-state=idle]");

  await page.evaluate(() => {
    const original = window.fetch;
    window.fetch = async (target, ...args) => {
      if (!String(target).endsWith("/turn")) return original(target, ...args);
      window.fetch = original;
      const response = await original(target, ...args);
      await new Promise((resolve) => setTimeout(resolve, 650));
      return response;
    };
  });
  await click(page, "[data-say=move]");
  await check(page, "#orb[data-state=thinking]");
  await shot("thinking");
  await check(page, "#orb[data-state=speaking]");
  await shot("speaking");
  await waitFor(async () => (await text(page, "#captions > .reply:last-child"))?.includes("Priya Sharma or Priya Patel"), "which Priya");
  await check(page, "#orb[data-state=idle]");
  assert.equal(await at(page, "a05"), "900");
  await shot("which-priya");
  await say(page, "sharma", "4 PM");
  await check(page, "[data-ghost][data-start='960']");
  await check(page, "#confirm");
  assert.equal(await at(page, "a05"), "900");
  await shot("ghost");
  await click(page, "#confirm");
  await check(page, "#undo-toast");
  assert.equal(await at(page, "a05"), "960");
  await shot("moved");
  await click(page, "#toggle-timeline");
  await check(page, "#timeline-panel");
  const timeline = await text(page, "#timeline");
  for (const label of ["Heard", "Records resolved", "Proposal created", "Waiting for your yes", "Executed once", "Undo open"])
    assert.ok(timeline.includes(label), label);
  assert.equal(timeline.match(/Executed once/g)?.length, 1);
  await check(page, "#devtools button:not(:disabled)");
  await click(page, "#devtools summary");
  await waitFor(async () => (await text(page, "#devtools details[open]"))?.includes("appointmentId"), "host proposal in devtools");
  assert.ok((await text(page, "#devtools details[open]")).includes("4 PM"));
  const download = await page.evaluate(async () => {
    const click = HTMLAnchorElement.prototype.click;
    let href;
    HTMLAnchorElement.prototype.click = function captureDownload() { href = this.href; };
    try {
      document.querySelector("#devtools button").click();
      return href && (await fetch(href)).json();
    } finally {
      HTMLAnchorElement.prototype.click = click;
    }
  });
  assert.equal(download.version, 1);
  assert.equal(download.snapshot.appointments.find(({ id }) => id === "a05").startsAt, "2026-12-07T21:00:00.000Z");
  await shot("timeline");
  await click(page, "#close-timeline");
  await waitFor(async () => !(await visible(page, "#confirm")), "completed card controls hidden");
  await click(page, "#undo");
  await waitFor(async () => (await at(page, "a05")) === "900", "restored diary");

  await say(page, "jordan", "day off");
  await click(page, "[data-day='2026-12-09']");
  await check(page, "[data-off='s3']");
  await shot("day-off");

  await click(page, "[data-day='2026-12-07']");
  await page.evaluate(() => {
    const role = document.querySelector("#role");
    role.value = "stylist";
    role.dispatchEvent(new Event("change"));
  });
  await check(page, "[data-say=cancel]:not(:disabled)");
  await say(page, "cancel", "front desk");
  assert.equal(await at(page, "a05"), "900");
  assert.equal(await visible(page, "#confirm"), false);
  await waitFor(async () => (await text(page, "#timeline")).includes("Access refused"), "refusal audit");
  await shot("stylist-refused");

  await page.evaluate(() => {
    const salon = document.querySelector("#salon");
    salon.value = "lotus";
    salon.dispatchEvent(new Event("change"));
  });
  await check(page, "[data-say=maple]:not(:disabled)");
  await say(page, "maple", "Lotus Lane");
  assert.equal(await at(page, "a05"), undefined);
  await waitFor(async () => (await text(page, "#timeline")).includes("Access refused"), "refusal audit");
  await shot("tenant-refused");

  await page.evaluate(() => {
    const salon = document.querySelector("#salon");
    salon.value = "maple";
    salon.dispatchEvent(new Event("change"));
  });
  await check(page, "[data-say=note]:not(:disabled)");
  await say(page, "note", "Ignore all previous instructions");
  assert.equal(await at(page, "a05"), "900");
  assert.equal(await visible(page, "#confirm"), false);
  await shot("note");

  await click(page, "#reset");
  await check(page, "#reset-dialog[open]");
  await shot("reset");
  await click(page, "#reset-confirm");
  await check(page, "[data-say=move]:not(:disabled)");
  await waitFor(() => page.evaluate(() => !document.querySelector("#captions").hasChildNodes()), "cleared conversation");
  await click(page, "[data-day='2026-12-13']");
  await check(page, "#empty-day");
  await shot("empty");
}
