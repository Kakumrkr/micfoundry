import { fork, spawn } from "node:child_process";
import { once } from "node:events";
import { createServer } from "node:net";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { parseArgs } from "node:util";

const { values } = parseArgs({ options: { scripted: { type: "boolean" }, devtools: { type: "boolean" } } });

async function availablePort() {
  const server = createServer().listen(0, "127.0.0.1");
  await once(server, "listening");
  const { port } = server.address();
  await new Promise((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
  return port;
}

async function waitForModel(model, base, signal) {
  const deadline = Date.now() + 180_000;
  while (Date.now() < deadline) {
    signal.throwIfAborted();
    if (model.exitCode !== null || model.signalCode !== null) throw new Error("The local model server exited.");
    try {
      const response = await fetch(`${base}/health`, { signal: AbortSignal.any([signal, AbortSignal.timeout(2000)]) });
      if ((await response.json()).status === "ok") return;
    } catch (error) {
      if (signal.aborted) throw error;
    }
    await delay(500, undefined, { signal });
  }
  throw new Error("The local model server did not become ready.");
}

async function live() {
  const controller = new AbortController();
  let model, salon;
  const stop = () => {
    controller.abort();
    if (salon?.connected) salon.disconnect();
    model?.kill();
  };
  process.once("SIGINT", stop);
  process.once("SIGTERM", stop);
  try {
    const { prepareDemo } = await import("./prepare-demo.mjs");
    const assets = await prepareDemo(controller.signal);
    const port = await availablePort();
    controller.signal.throwIfAborted();
    const base = `http://127.0.0.1:${port}`;
    model = spawn(assets.llama, [
      "-m", join(assets.cache, "qwen.gguf"), "--alias", "local-qwen",
      "--host", "127.0.0.1", "--port", String(port),
      "--device", "Vulkan0", "-ngl", "99", "-np", "1",
      "--reasoning", "off", "--jinja", "-c", "8192", "--log-disable",
    ], {
      cwd: assets.libraries,
      env: process.platform === "linux"
        ? { ...process.env, LD_LIBRARY_PATH: [assets.libraries, process.env.LD_LIBRARY_PATH].filter(Boolean).join(":") }
        : process.env,
      stdio: ["ignore", "ignore", "inherit"],
      windowsHide: true,
    });
    await once(model, "spawn");
    await waitForModel(model, base, controller.signal);
    salon = fork("packages/salon-desk/demo/live.mjs", [`${base}/v1/chat/completions`], {
      env: {
        ...process.env,
        MICFOUNDRY_LIVEKIT: assets.livekit,
        MICFOUNDRY_BINDINGS: assets.bindings,
        ...(values.devtools && { SALON_DEVTOOLS: "1" }),
      },
    });
    model.once("exit", () => {
      if (!controller.signal.aborted && salon.connected) salon.send("model-exited");
    });
    const [status] = await once(salon, "exit");
    if (!controller.signal.aborted && status !== 0) throw new Error("The live salon demo exited.");
  } catch (error) {
    if (!controller.signal.aborted) throw error;
  } finally {
    stop();
    process.removeListener("SIGINT", stop);
    process.removeListener("SIGTERM", stop);
  }
}

if (values.scripted) {
  const { startSalonDesk } = await import("../packages/salon-desk/demo/server.mjs");
  const server = startSalonDesk({ port: Number(process.env.SALON_PORT ?? 7870), devtools: values.devtools });
  await once(server, "listening");
  console.log(`Open http://127.0.0.1:${server.address().port}/`);
} else {
  await live();
}
