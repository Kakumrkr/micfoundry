import { dispose } from "@livekit/rtc-node";
import { groqModel, hostedConversationBudget } from "../dist/index.js";
import { createVoiceReply, joinVoiceRoom } from "../dist/voice-room.js";
import { deepgramSpeech } from "./cloud-speech.mjs";
import { uiTools } from "./host.mjs";
import { hostedDemo } from "./hosted-http.mjs";

function required(name) {
  const value = process.env[name];
  if (!value?.trim())
    throw new Error(`Set ${name} before starting the hosted demo`);
  return value.trim();
}

const port = Number(process.env.PORT ?? 7870);
const origin = new URL(
  process.env.PUBLIC_ORIGIN ??
    process.env.RENDER_EXTERNAL_URL ??
    `http://127.0.0.1:${port}`,
);
if (
  origin.protocol !== "https:" &&
  origin.origin !== `http://127.0.0.1:${port}`
)
  throw new Error("The hosted demo requires an HTTPS origin");
const media = new URL(required("LIVEKIT_URL"));
if (media.protocol !== "wss:" || media.username || media.password)
  throw new Error("Use a secure LiveKit WebSocket URL");
const invite = required("DEMO_INVITE");
if (!/^[\w-]{32,128}$/.test(invite))
  throw new Error(
    "Set DEMO_INVITE to a random URL-safe string of 32 to 128 characters",
  );
const speech = deepgramSpeech({ apiKey: required("DEEPGRAM_API_KEY") });
const model = groqModel({
  apiKey: required("GROQ_API_KEY"),
  zeroDataRetention: process.env.GROQ_ZERO_DATA_RETENTION === "true",
});
const demo = hostedDemo({
  base: origin.origin,
  url: media.href,
  key: required("LIVEKIT_API_KEY"),
  secret: required("LIVEKIT_API_SECRET"),
  invite,
  connect: ({ host, ...room }) => {
    let remaining = 12;
    const reply = createVoiceReply({
      speech,
      model,
      tools: host.tools,
      uiTools,
      send: host.send,
      predictRead: (screen) =>
        typeof screen.view === "string"
          ? { action: "readBoard", input: { view: screen.view } }
          : undefined,
    });
    return joinVoiceRoom({
      ...room,
      budgetTokens: hostedConversationBudget,
      trace: (record) => console.log(JSON.stringify(record)),
      reply(samples, turn) {
        if (remaining <= 0) throw new Error("Demo turn limit reached");
        remaining--;
        return reply(samples, turn);
      },
    }).catch((error) => {
      const detail = String(error?.message ?? "Unknown error")
        .replaceAll(room.token, "[redacted]")
        .replaceAll(room.url, "[LiveKit URL]");
      console.error("LiveKit room startup failed", detail.slice(0, 240));
      throw error;
    });
  },
});
const address =
  process.env.BIND_ADDRESS ??
  (origin.protocol === "https:" ? "0.0.0.0" : "127.0.0.1");
demo.server.listen(port, address, () =>
  console.log(`Demo available at ${origin.origin}`),
);
let stopping = false;
function stop() {
  if (stopping) return;
  stopping = true;
  void demo.close().then(dispose);
}
for (const signal of ["SIGINT", "SIGTERM"])
  process.once(signal, stop);
