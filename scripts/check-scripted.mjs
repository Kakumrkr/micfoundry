import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { createInterface } from "node:readline";

const windows = process.platform === "win32";
const demo = spawn(windows ? process.env.ComSpec : "pnpm", windows
  ? ["/d", "/c", "pnpm demo --scripted"]
  : ["demo", "--scripted"], {
  detached: !windows,
  env: { ...process.env, SALON_PORT: "0" },
  stdio: ["ignore", "pipe", "inherit"],
  windowsHide: true,
});

function stopProcessGroup(pid) {
  try { process.kill(-pid, "SIGTERM"); } catch (error) {
    if (error.code !== "ESRCH") throw error;
  }
}

try {
  const { promise, resolve, reject } = Promise.withResolvers();
  const lines = createInterface({ input: demo.stdout });
  const deadline = setTimeout(() => reject(new Error("Scripted demo did not start")), 60_000);
  demo.on("error", reject);
  demo.on("exit", (code) => reject(new Error(`Scripted demo exited (${code})`)));
  lines.on("line", (line) => {
    const url = /^Open (http:\/\/127\.0\.0\.1:\d+)\/$/.exec(line)?.[1];
    if (url) resolve(url);
    else console.log(line);
  });
  const origin = await promise.finally(() => {
    clearTimeout(deadline);
    lines.close();
  });
  const config = await fetch(`${origin}/salon/config`, { signal: AbortSignal.timeout(5000) });
  assert.deepEqual(await config.json(), { mode: "scripted", devtools: false });
  const send = (path, body, key) => fetch(`${origin}/salon/${path}`, {
    method: "POST",
    headers: { origin, ...(key && { authorization: `Bearer ${key}` }) },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(5000),
  });
  const session = await send("session", { tenantId: "maple", role: "front-desk" });
  assert.equal(session.status, 200);
  const { key } = await session.json();
  try {
    const turn = await send("turn", {
      type: "typed", id: "packaging-smoke", text: "Move Priya's 3 PM to 4", screen: {},
    }, key);
    assert.equal(turn.status, 200);
    const frames = await turn.json();
    assert.ok(frames.some(({ packet }) => packet?.role === "assistant" && /Priya Sharma.*Priya Patel/.test(packet.text)));
    assert.deepEqual(frames.at(-1).packet, { type: "receipt", id: "packaging-smoke", status: "done" });
  } finally {
    assert.equal((await send("close", undefined, key)).status, 204);
  }
  console.log("One scripted salon turn completed against the real host.");
} finally {
  if (demo.pid) {
    if (windows) {
      const stop = spawn("taskkill.exe", ["/pid", String(demo.pid), "/t", "/f"], { windowsHide: true });
      await new Promise((resolve) => { stop.once("error", resolve); stop.once("exit", resolve); });
    } else {
      stopProcessGroup(demo.pid);
    }
  }
}
