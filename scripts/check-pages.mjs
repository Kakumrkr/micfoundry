import assert from "node:assert/strict";
import { mkdir } from "node:fs/promises";
import { click, openChrome, waitFor } from "./bench/chrome.mjs";
import { servePages } from "./serve-pages.mjs";

const badRequests = [];
await mkdir(".notes/bench", { recursive: true });
const deployed = process.argv[2];
const { server, url } = deployed ? { url: deployed } : await servePages(0, (path) => badRequests.push(path));
let page;
try {
  page = await openChrome(url, undefined, {
    ready: () => !!document.querySelector("#replays")?.options.length,
    async prepare({ call }) {
      await call("Page.addScriptToEvaluateOnNewDocument", { source: `
        window.clipsPlayed = [];
        window.Audio = new Proxy(window.Audio, { construct(Audio, args) {
          const clip = new Audio(...args);
          clip.addEventListener('playing', () => window.clipsPlayed.push(clip.src));
          return clip;
        }});
        navigator.mediaDevices.getUserMedia = () => { throw new Error('Replay requested the microphone'); };`,
      });
    },
  });
  const booking = () => page.evaluate(() => document.querySelector('[data-booking="a05"]')?.dataset.start);
  await click(page, "#toggle-timeline");
  for (const [id, caption, count] of [["move", "4 PM", 4], ["note", "Ignore all previous instructions", 2], ["cancel", "front desk", 2]]) {
    await page.evaluate((value) => {
      const select = document.querySelector("#replays");
      select.value = value;
      select.dispatchEvent(new Event("change"));
      window.clipsPlayed.length = 0;
    }, id);
    await waitFor(async () => await booking() === "900", `${id} initial diary`);
    await click(page, "#play-replay");
    if (id === "move") {
      await waitFor(() => page.evaluate(() => !!document.querySelector("[data-ghost]")), "move preview");
      assert.equal(await booking(), "900");
    }
    await waitFor(() => page.evaluate(() => document.querySelector("#play-replay").textContent === "Replay again"), `${id} complete`);
    assert.ok((await page.evaluate(() => document.querySelector("#captions > .reply:last-child")?.textContent ?? "")).includes(caption));
    assert.equal(await booking(), id === "move" ? "960" : "900");
    assert.equal(await page.evaluate(() => window.clipsPlayed.length), count);
    const timeline = await page.evaluate(() => document.querySelector("#timeline").textContent);
    if (id === "move") assert.match(timeline, /Executed once/);
    if (id === "cancel") assert.match(timeline, /Access refused/);
    console.log(`${id}: ${count} audio clips decoded, diary and replay verified`);
  }
  assert.deepEqual(page.errors, []);
  assert.deepEqual(badRequests, []);
} finally {
  page?.close();
  server?.closeAllConnections();
  server?.close();
}
