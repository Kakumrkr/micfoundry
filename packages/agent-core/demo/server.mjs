import { spawn } from "node:child_process";
import { randomBytes, randomUUID } from "node:crypto";
import { createServer } from "node:http";
import { resolve } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { localModel } from "../dist/index.js";
import { createVoiceReply, joinVoiceRoom } from "../dist/voice-room.js";
import { createBoardTurnModel } from "./board-model.mjs";
import { createDemoHost, uiTools } from "./host.mjs";
import { demoHttp, json, roomToken } from "./http.mjs";
import { localDetector, localSpeech, replyTts } from "./local-speech.mjs";

const salonMode = process.argv.includes("--salon");
const boardPort = salonMode ? 7871 : 7870;
const base = `http://127.0.0.1:${boardPort}`;
const url = "ws://127.0.0.1:7880";
const room = randomUUID();
const secret = randomBytes(32).toString("hex");
const access = randomBytes(24).toString("hex");
const token = (identity, roomName = room) =>
  roomToken({
    key: "localdemo",
    secret,
    room: roomName,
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
const pronunciation = salonMode ? await import("../../salon-desk/demo/pronunciation.mjs") : undefined;
const speech = await localSpeech({ lexicon: await pronunciation?.salonLexicon() });
const fillerChunks = await Array.fromAsync(speech.synthesize(
  "One moment.",
  AbortSignal.timeout(10_000),
));
const filler = new Int16Array(fillerChunks.reduce((length, chunk) => length + chunk.length, 0));
let fillerOffset = 0;
for (const chunk of fillerChunks) {
  filler.set(chunk, fillerOffset);
  fillerOffset += chunk.length;
}
const host = createDemoHost({ base, access });
process.once("exit", host.close);
const model = localModel({
  endpoint: process.argv[2],
  model: "local-qwen",
  policy: speech.policy,
});
const benchmarking = process.env.VOICE_TOOLKIT_BENCH === "1";
if (benchmarking) console.log(JSON.stringify({ replyTts }));
await joinVoiceRoom({
  url,
  token: token("worker"),
  listener: "listener",
  detector: localDetector(),
  filler,
  trace: (record) => console.log(JSON.stringify(record)),
  reply(samples, turn) {
    let request = turn.text;
    const boardModel = createBoardTurnModel(model, () => request, turn.screen.view);
    if (benchmarking) {
      const complete = boardModel.complete;
      boardModel.complete = async (...args) => {
        const result = await complete(...args);
        if ("call" in result) {
          const { name, arguments: input } = result.call.function;
          console.log(JSON.stringify({ benchmarkCall: { name, input } }));
        }
        return result;
      };
    }
    return createVoiceReply({
      speech: {
        ...speech,
        async transcribe(audio, signal) {
          request = await speech.transcribe(audio, signal);
          return request;
        },
      },
      model: boardModel,
      tools: host.tools,
      uiTools,
      send: host.send,
      predictRead: (screen) =>
        typeof screen.view === "string"
          ? { action: "readBoard", input: { view: screen.view } }
          : undefined,
    })(samples, turn);
  },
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
).listen(boardPort, "127.0.0.1", () => {
  if (!salonMode) console.log(`Open ${base}/#${access}`);
});

if (salonMode) {
  const { startSalonDesk } = await import("../../salon-desk/demo/server.mjs");
  const salon = startSalonDesk({
    board: `${base}/#${access}`,
    live: {
      model,
      speech: {
        ...speech,
        async transcribe(...args) { return pronunciation.normalizeSalonTranscript(await speech.transcribe(...args)); },
        synthesize: (answer, ...args) => speech.synthesize(pronunciation.formatSalonSpeech(answer), ...args),
      },
      async join(options) {
        const mediaRoom = randomUUID();
        const close = await joinVoiceRoom({
          ...options, url, token: token("worker", mediaRoom), listener: "listener",
        });
        return { credentials: { url, token: token("listener", mediaRoom) }, close };
      },
    },
  });
  salon.on("listening", () => console.log("Open http://127.0.0.1:7870/"));
}
