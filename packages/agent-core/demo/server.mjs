import { spawn } from "node:child_process";
import { randomBytes, randomUUID } from "node:crypto";
import { createServer } from "node:http";
import { resolve } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { localModel } from "../dist/index.js";
import { createVoiceReply, joinVoiceRoom } from "../dist/voice-room.js";
import { createDemoHost, uiTools } from "./host.mjs";
import { demoHttp, json, roomToken } from "./http.mjs";
import { localDetector, localSpeech } from "./local-speech.mjs";

const base = "http://127.0.0.1:7870";
const url = "ws://127.0.0.1:7880";
const room = randomUUID();
const secret = randomBytes(32).toString("hex");
const access = randomBytes(24).toString("hex");
const token = (identity) =>
  roomToken({
    key: "localdemo",
    secret,
    room,
    identity,
    seconds: 900,
  });
const media = spawn(resolve(".notes/bench/livekit-server.exe"), [], {
  windowsHide: true,
  stdio: ["ignore", "ignore", "inherit"],
  env: {
    ...process.env,
    LIVEKIT_CONFIG: JSON.stringify({
      port: 7880,
      bind_addresses: ["127.0.0.1"],
      keys: { localdemo: secret },
      rtc: {
        node_ip: "127.0.0.1",
        enable_loopback_candidate: true,
        tcp_port: 7881,
        udp_port: 7882,
      },
    }),
  },
});
process.on("exit", () => media.kill());
process.on("SIGINT", () => process.exit(0));
process.on("SIGTERM", () => process.exit(0));
media.on("exit", () => process.exit(1));
for (let attempt = 0; ; attempt++) {
  try {
    if ((await fetch("http://127.0.0.1:7880")).ok) break;
  } catch {}
  if (attempt === 100) throw new Error("Local media server startup timed out");
  await delay(100);
}
const speech = await localSpeech();
const filler = await speech.synthesize(
  "One moment.",
  AbortSignal.timeout(10_000),
);
const host = createDemoHost({ base, access });
process.once("exit", host.close);
const model = localModel({
  endpoint: process.argv[2],
  model: "local-qwen",
  policy: speech.policy,
});
if (process.env.VOICE_TOOLKIT_BENCH === "1") {
  const complete = model.complete;
  model.complete = async (...args) => {
    const result = await complete(...args);
    if ("call" in result) {
      const { name, arguments: input } = result.call.function;
      console.log(JSON.stringify({ benchmarkCall: { name, input } }));
    }
    return result;
  };
}
await joinVoiceRoom({
  url,
  token: token("worker"),
  listener: "listener",
  detector: localDetector(),
  filler,
  trace: (record) => console.log(JSON.stringify(record)),
  reply: createVoiceReply({
    speech,
    model,
    tools: host.tools,
    uiTools,
    send: host.send,
    predictRead: (screen) =>
      typeof screen.view === "string"
        ? { action: "readBoard", input: { view: screen.view } }
        : undefined,
  }),
});
createServer(
  demoHttp(async (req, res) => {
    if (req.headers.host !== new URL(base).host)
      return res.writeHead(403).end();
    if (req.method === "POST" && req.url === "/decision") {
      return host.decide(req, res);
    }
    if (
      req.method === "POST" &&
      req.url === "/join" &&
      req.headers.origin === base &&
      req.headers.authorization === `Bearer ${access}`
    ) {
      return json(res, 200, {
        url,
        token: token("listener"),
        label: host.label,
      });
    }
    return res.writeHead(404).end();
  }),
).listen(7870, "127.0.0.1", () => console.log(`Open ${base}/#${access}`));
