import assert from "node:assert/strict";
import { once } from "node:events";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { gzipSync } from "node:zlib";
import { parseArgs } from "node:util";
import { startSalonDesk } from "../../packages/salon-desk/demo/server.mjs";
import { click, openChrome, waitFor } from "../bench/chrome.mjs";
import { inspectPage, reducedMotionIssues } from "./accessibility.mjs";
import { flow } from "./flow.mjs";

const { values } = parseArgs({ options: { check: { type: "boolean" }, browser: { type: "string" } } });
const folder = ".notes/shots/s18";
await mkdir(join(folder, "..", "..", "bench"), { recursive: true });
await mkdir(folder, { recursive: true });
const server = startSalonDesk({ port: 0, devtools: true });
await once(server, "listening");
const url = `http://127.0.0.1:${server.address().port}/`;
const names = [];
const limit = 300_000;
const problems = [];

async function checkPage(page, name) {
  for (const issue of await page.evaluate(inspectPage)) problems.push(`${name}: ${issue}`);
  const { nodes } = await page.call("Accessibility.getFullAXTree");
  const controls = new Set(["button", "combobox", "textbox", "link"]);
  for (const node of nodes)
    if (!node.ignored && controls.has(node.role?.value) && !node.name?.value?.trim())
      problems.push(`${name}: ${node.role.value} has no accessible name`);
}

async function run(width, height, theme) {
  const prefix = `${width}x${height}-${theme}`;
  const page = await openChrome(url, values.browser, {
    prepare: async ({ call }) => {
      await call("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor: 1, mobile: false });
      await call("Page.addScriptToEvaluateOnNewDocument", {
        source: `localStorage.setItem("salon-theme", "${theme}")`,
      });
    },
    ready: () => document.querySelector("#intro")?.open,
  });
  let screenshots = 0;
  async function shot(state) {
    const name = `${prefix}-${state}`;
    if (values.check) await checkPage(page, name);
    await page.evaluate(() => document.fonts.ready.then(() => true));
    const { data } = await page.call("Page.captureScreenshot", { format: "png", fromSurface: true });
    const png = Buffer.from(data, "base64");
    if (png.length >= limit) problems.push(`${name}: ${png.length} bytes exceeds screenshot limit`);
    await writeFile(join(folder, `${name}.png`), png);
    screenshots++;
    names.push(name);
  }
  try {
    await flow(page, shot);
    await page.evaluate(() => {
      const original = window.fetch;
      window.fetch = (url, ...args) => String(url).endsWith("/turn") ?
        Promise.resolve(Response.json({}, { status: Number(window.testStatus) })) : original(url, ...args);
      window.testStatus = 429;
      document.querySelector("[data-say=move]").click();
    });
    await waitFor(() => page.evaluate(() => document.querySelector("#notice").dataset.kind === "quota"), "quota state");
    await shot("quota");
    await page.evaluate(() => {
      window.testStatus = 503;
      document.querySelector("[data-say=move]").click();
    });
    await waitFor(() => page.evaluate(() => document.querySelector("#notice").dataset.kind === "provider"), "provider state");
    await shot("provider");
    await page.evaluate(() => dispatchEvent(new Event("offline")));
    await shot("reconnecting");

    await page.call("Page.addScriptToEvaluateOnNewDocument", {
      source: `
        localStorage.setItem("salon-intro","seen");
        const originalFetch = window.fetch;
        window.fetch = async (url, ...args) => {
          if (String(url).endsWith("/config.json")) return Response.json({ mode: "live" });
          if (String(url).endsWith("/session")) {
            const result = await originalFetch(url, ...args);
            return Response.json({ ...await result.json(), expiresAt: Date.now() + 297000 });
          }
          if (String(url).endsWith("/join")) {
            await new Promise(resolve => { window.releaseTestJoin = resolve; });
            throw new DOMException("Permission denied", "NotAllowedError");
          }
          return originalFetch(url, ...args);
        };
      `,
    });
    await page.call("Page.navigate", { url: `${url}?status-fixture` });
    await waitFor(() => page.evaluate(() => document.querySelector("#mode")?.textContent === "Live microphone" && !!document.querySelector("#salon option")), "loaded status fixtures");
    await click(page, "#connect");
    await waitFor(() => page.evaluate(() => typeof window.releaseTestJoin === "function" && document.querySelector("#connect").disabled), "connecting state");
    await shot("connecting");
    await page.evaluate(() => window.releaseTestJoin());
    await waitFor(() => page.evaluate(() => document.querySelector("#notice").dataset.kind === "denied"), "microphone denied");
    await shot("mic-denied");
    await page.evaluate(() => { document.querySelector("#notice").hidden = true; });
    await waitFor(() => page.evaluate(() => !document.querySelector("#session-time").hidden), "hosted session time");
    await shot("session-time");
    if (values.check) {
      await page.call("Emulation.setEmulatedMedia", { features: [{ name: "prefers-reduced-motion", value: "reduce" }] });
      await page.evaluate(() => {
        document.querySelector("#orb").dataset.state = "thinking";
        document.querySelector(".orb-ring").getBoundingClientRect();
      });
      for (const issue of await page.evaluate(reducedMotionIssues)) problems.push(`${prefix}: reduced motion allowed ${issue}`);
      await page.call("Emulation.setDeviceMetricsOverride", { width: 1920, height: 1080, deviceScaleFactor: 1, mobile: false });
      await checkPage(page, `1920-${theme}`);
      problems.push(...page.errors.map((error) => `${prefix}: ${error}`));
    }
    console.log(`${prefix}: ${screenshots} states`);
  } catch (error) {
    const state = await page.evaluate(() => ({ mode: document.querySelector("#mode")?.textContent, status: document.querySelector("#status")?.textContent, notice: document.querySelector("#notice")?.textContent })).catch(() => ({}));
    throw new Error(`${prefix}: ${error.message}\n${JSON.stringify(state)}\n${page.errors.join("\n")}`, { cause: error });
  } finally {
    page.close();
  }
}

try {
  for (const [width, height] of [[1440, 900], [768, 1024]])
    for (const theme of ["light", "dark"]) await run(width, height, theme);

  const modules = [
    ...["app", "assistant", "calendar", "audio", "prompts"].map((name) => `packages/salon-desk/demo/${name}.js`),
    ...["index", "client", "connection", "confirmation-card", "devtools", "livekit", "protocol", "replay"].map((name) => `packages/browser-sdk/dist/${name}.js`),
  ];
  const bytes = (await Promise.all(modules.map((file) => readFile(file)))).reduce((total, module) => total + gzipSync(module).length, 0);
  assert.ok(bytes < 150_000, `Page JavaScript is ${bytes} bytes gzipped`);
  assert.deepEqual(problems, []);
  console.log(`${names.length} screenshots under 300 KB, scripted flows passed, ${bytes} bytes gzipped JavaScript excluding LiveKit.`);
} finally {
  await new Promise((resolve) => server.close(resolve));
}
