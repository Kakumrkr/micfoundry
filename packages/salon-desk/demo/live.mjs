import { spawn } from "node:child_process";
import { randomBytes, randomUUID } from "node:crypto";
import { resolve } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { roomToken } from "../../agent-core/demo/http.mjs";
import { localSpeech, replyTts } from "../../agent-core/demo/local-speech.mjs";
import { localModel } from "../../agent-core/dist/index.js";
import { joinVoiceRoom } from "../../agent-core/dist/voice-room.js";
import { formatSalonSpeech, normalizeSalonTranscript, salonLexicon } from "./pronunciation.mjs";
import { startSalonDesk } from "./server.mjs";

const url = "ws://127.0.0.1:7880";
const secret = randomBytes(32).toString("hex");
const token = (identity, room) => roomToken({
  key: "localdemo", secret, room, identity, seconds: 900,
});
const media = spawn(process.env.MICFOUNDRY_LIVEKIT ?? resolve(".notes/bench/livekit-server.exe"), [], {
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
process.on("disconnect", () => process.exit(0));
process.on("message", (message) => { if (message === "model-exited") process.exit(1); });
media.on("exit", () => process.exit(1));
for (let attempt = 0; ; attempt++) {
  try {
    if ((await fetch("http://127.0.0.1:7880")).ok) break;
  } catch {}
  if (attempt === 100) throw new Error("Local media server startup timed out");
  await delay(100);
}
const speech = await localSpeech({ lexicon: await salonLexicon(), bindings: process.env.MICFOUNDRY_BINDINGS });
const model = localModel({
  endpoint: process.argv[2],
  model: "local-qwen",
  policy: speech.policy,
});
if (process.env.VOICE_TOOLKIT_BENCH === "1") console.log(JSON.stringify({ replyTts }));
const salon = startSalonDesk({
  devtools: process.env.SALON_DEVTOOLS === "1",
  live: {
    model,
    speech: {
      ...speech,
      async transcribe(...args) {
        return normalizeSalonTranscript(await speech.transcribe(...args));
      },
      synthesize: (answer, ...args) => speech.synthesize(formatSalonSpeech(answer), ...args),
    },
    async join(options) {
      const room = randomUUID();
      const close = await joinVoiceRoom({
        ...options, url, token: token("worker", room), listener: "listener",
      });
      return { credentials: { url, token: token("listener", room) }, close };
    },
  },
});
salon.on("listening", () => console.log("Open http://127.0.0.1:7870/"));
