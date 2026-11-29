import { spawn } from "node:child_process";
import { createHmac, randomBytes, randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { createServer } from "node:http";
import { resolve } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { localModel } from "../dist/index.js";
import { createVoiceReply, joinVoiceRoom } from "../dist/voice-room.js";
import { createDemoHost, uiTools } from "./host.mjs";
import { localDetector, localSpeech } from "./local-speech.mjs";

const base = "http://127.0.0.1:7870";
const url = "ws://127.0.0.1:7880";
const room = randomUUID();
const secret = randomBytes(32).toString("hex");
const access = randomBytes(24).toString("hex");
const encode = (obj) => Buffer.from(JSON.stringify(obj)).toString("base64url");
function token(sub) {
  const jwt =
    encode({ alg: "HS256", typ: "JWT" }) +
    "." +
    encode({
      iss: "localdemo",
      sub,
      exp: Math.floor(Date.now() / 1000) + 900,
      video: { roomJoin: true, room },
    });
  return `${jwt}.${createHmac("sha256", secret).update(jwt).digest("base64url")}`;
}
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
await joinVoiceRoom({
  url,
  token: token("worker"),
  listener: "listener",
  detector: localDetector(),
  filler,
  trace: (record) => console.log(JSON.stringify(record)),
  reply: createVoiceReply({
    speech,
    model: localModel({
      endpoint: process.argv[2],
      model: "local-qwen",
      policy: speech.policy,
    }),
    tools: host.tools,
    uiTools,
    send: host.send,
    predictRead: (screen) =>
      typeof screen.view === "string"
        ? { action: "readBoard", input: { view: screen.view } }
        : undefined,
  }),
});
const files = new Map([
  ["/", ["demo/index.html", "text/html"]],
  ["/client.js", ["demo/client.js", "text/javascript"]],
  ["/livekit-global.js", ["demo/livekit-global.js", "text/javascript"]],
  [
    "/livekit.js",
    [
      "node_modules/livekit-client/dist/livekit-client.umd.js",
      "text/javascript",
    ],
  ],
]);
for (const module of [
  "index",
  "client",
  "connection",
  "confirmation-card",
  "livekit",
  "protocol",
]) {
  files.set(`/sdk/${module}.js`, [`dist/${module}.js`, "text/javascript"]);
}
createServer(async (req, res) => {
  res.setHeader("Cache-Control", "no-store");
  res.setHeader("Referrer-Policy", "no-referrer");
  res.setHeader("X-Frame-Options", "DENY");
  if (req.headers.host !== new URL(base).host) return res.writeHead(403).end();
  if (req.method === "POST" && req.url === "/decision") {
    try {
      return await host.decide(req, res);
    } catch {
      if (res.headersSent) return res.end();
      return res.writeHead(500).end();
    }
  }
  if (
    req.method === "POST" &&
    req.url === "/join" &&
    req.headers.origin === base &&
    req.headers.authorization === `Bearer ${access}`
  ) {
    return res
      .writeHead(200, { "content-type": "application/json" })
      .end(
        JSON.stringify({ url, token: token("listener"), label: host.label }),
      );
  }
  const file = files.get(req.url);
  if (req.method !== "GET" || !file) return res.writeHead(404).end();
  try {
    const body = await readFile(resolve("packages/browser-sdk", file[0]));
    res.writeHead(200, { "content-type": file[1] }).end(body);
  } catch {
    res.writeHead(500).end();
  }
}).listen(7870, "127.0.0.1", () => console.log(`Open ${base}/#${access}`));
