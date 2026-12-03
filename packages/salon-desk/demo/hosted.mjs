import { randomUUID } from "node:crypto";
import { deepgramSpeech } from "../../agent-core/demo/cloud-speech.mjs";
import { limitHostedTurns } from "../../agent-core/demo/hosted-http.mjs";
import { roomToken } from "../../agent-core/demo/http.mjs";
import { groqModel, hostedConversationBudget } from "../../agent-core/dist/index.js";
import { createLevelGate } from "../../agent-core/dist/level-gate.js";
import { disposeVoiceRuntime, joinVoiceRoom } from "../../agent-core/dist/voice-room.js";
import { createHostedQuota } from "./hosted-quota.mjs";
import { formatSalonSpeech, normalizeSalonTranscript } from "./pronunciation.mjs";
import { startSalonDesk } from "./server.mjs";

function required(name) {
  const value = process.env[name]?.trim();
  if (!value) throw new Error(`Set ${name} before starting the hosted demo`);
  return value;
}

const port = Number(process.env.PORT ?? 7870);
const loopback = `http://127.0.0.1:${port}`;
const origin = new URL(process.env.PUBLIC_ORIGIN ?? process.env.RENDER_EXTERNAL_URL ?? loopback);
if (origin.protocol !== "https:" && origin.origin !== loopback) throw new Error("Use an HTTPS public origin");
const url = new URL(required("LIVEKIT_URL"));
if (url.protocol !== "wss:" || url.username || url.password) throw new Error("Use a secure LiveKit WebSocket URL");
const key = required("LIVEKIT_API_KEY");
const secret = required("LIVEKIT_API_SECRET");
const deepgramKey = required("DEEPGRAM_API_KEY");
const groqKey = required("GROQ_API_KEY");
if (process.env.GROQ_ZERO_DATA_RETENTION !== "true") throw new Error("Verify Groq Zero Data Retention before starting the demo");
const invite = required("DEMO_INVITE");
if (!/^[\w-]{32,128}$/.test(invite)) throw new Error("Use a random URL-safe DEMO_INVITE of 32 to 128 characters");
const quota = createHostedQuota();
const groqTransport = quota.groq();

function createLive() {
  let recognitionSamples = 0;
  let synthesisSamples = 0;
  let groqTokens = 0;
  let unreportedGroqResponses = 0;
  const deepgram = deepgramSpeech({ apiKey: deepgramKey, onRecognitionSamples: (count) => { recognitionSamples += count; } });
  const model = groqModel({ apiKey: groqKey, zeroDataRetention: true, transport: groqTransport,
    onUsage(count) {
      if (count === undefined) unreportedGroqResponses++;
      else groqTokens += count;
    },
  });
  const speech = {
    ...deepgram,
    async *synthesize(answer, signal) {
      for await (const chunk of deepgram.synthesize(formatSalonSpeech(answer), signal)) {
        synthesisSamples += chunk.length;
        yield chunk;
      }
    },
  };
  return { model, speech, async join({ reply, ...options }) {
    const room = `salon-${randomUUID()}`;
    const token = (identity, video) => roomToken({ key, secret, room, identity, seconds: 60, video });
    const limits = limitHostedTurns({ reply, openTranscription(signal) {
      const stream = deepgram.openTranscription(signal);
      return { ...stream, async finish() { return normalizeSalonTranscript(await stream.finish()); } };
    } });
    const disconnect = await joinVoiceRoom({
      ...options, ...limits, url: url.href, token: token("worker"), listener: "listener",
      detector: createLevelGate(), handsFreeIdleMs: 60_000, budgetTokens: hostedConversationBudget,
    });
    return {
      credentials: { url: url.href, token: token("listener", { canPublishSources: ["microphone"], canPublishData: true }) },
      async close() {
        try { await disconnect(); }
        finally {
          console.log(JSON.stringify({ event: "session.usage", session: room,
            deepgramRecognitionSeconds: recognitionSamples / 16_000,
            deepgramSynthesisSeconds: synthesisSamples / 24_000, groqTokens, unreportedGroqResponses,
          }));
        }
      },
    };
  } };
}

const server = startSalonDesk({ port, hosted: {
  origin: origin.origin, address: process.env.BIND_ADDRESS ?? (origin.protocol === "https:" ? "0.0.0.0" : "127.0.0.1"),
  invite, quota: quota.status, createLive,
  replayUrl: "https://kakumrkr.github.io/voice-toolkit/",
} });
server.on("listening", () => console.log(`Demo available at ${origin.origin}`));
function stop() {
  const sessions = server.closeSessions();
  server.close(() => { void sessions.then(disposeVoiceRuntime); });
}
for (const signal of ["SIGINT", "SIGTERM"]) process.once(signal, stop);
