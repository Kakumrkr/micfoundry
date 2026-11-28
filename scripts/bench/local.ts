import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync, renameSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { cpus, release } from "node:os";
import { resolve } from "node:path";
import { createInterface } from "node:readline";
import { Readable } from "node:stream";
import { setTimeout as delay } from "node:timers/promises";

const [base, roundsArg, gpu, driver] = process.argv.slice(2);
const rounds = Number(roundsArg);
assert(
  base &&
    /^http:\/\/127\.0\.0\.1:\d+$/.test(base) &&
    Number.isInteger(rounds) &&
    rounds > 0,
);
const cache = resolve(".notes/bench");
const localRequire = createRequire(resolve(cache, "package.json"));
const sherpa = localRequire("sherpa-onnx-node");
const whisper = localRequire("@fugood/whisper.node");
const asr = resolve(
  cache,
  "sherpa-onnx-nemotron-speech-streaming-en-0.6b-160ms-int8-2026-04-25",
);
const voice = resolve(cache, "kokoro-int8-en-v0_19");
const sampleRate = 16000;
const roundMs = (ms: number) => Math.round(ms * 10) / 10;

// The pinned US dictionary contains "ore" but omits its homophone "or".
const lexicon = resolve(cache, "bench-lexicon.txt");
writeFileSync(
  lexicon,
  `${readFileSync(resolve(cache, "lexicon-en-us.txt"), "utf8")}\nor || ˈ oː ɹ\n`,
);
const tts = new sherpa.OfflineTts({
  model: {
    kokoro: {
      model: resolve(voice, "model.int8.onnx"),
      voices: resolve(voice, "voices.bin"),
      tokens: resolve(voice, "tokens.txt"),
      lexicon,
    },
    provider: "cpu",
    numThreads: 4,
  },
  maxNumSentences: 1,
});
const nemotron = new sherpa.OnlineRecognizer({
  featConfig: { sampleRate, featureDim: 80 },
  modelConfig: {
    transducer: {
      encoder: resolve(asr, "encoder.int8.onnx"),
      decoder: resolve(asr, "decoder.int8.onnx"),
      joiner: resolve(asr, "joiner.int8.onnx"),
    },
    tokens: resolve(asr, "tokens.txt"),
    numThreads: 4,
    provider: "cpu",
  },
  decodingMethod: "greedy_search",
  enableEndpoint: false,
});
const whisperCtx = await whisper.initWhisper(
  { filePath: resolve(cache, "ggml-base.en.bin"), useGpu: true },
  "vulkan",
);
const fixtures = [
  "Show my next appointment.",
  "Find an open slot on Tuesday.",
  "Move my meeting with Alex to Friday.",
  "Cancel the afternoon booking.",
].map((text, index) => {
  const { samples, sampleRate: sourceRate } = tts.generate({
    text,
    sid: index % 2,
    speed: 1,
  });
  const audio: Float32Array = new sherpa.LinearResampler(
    sourceRate,
    sampleRate,
  ).flush(samples);
  assert(
    audio.length && audio.some((sample) => Math.abs(sample) > 0.01),
    "Silent input fixture",
  );
  const pcm = Int16Array.from(audio, (x) =>
    Math.round(Math.max(-1, Math.min(1, x)) * 32767),
  );
  // Replay exactly the same quantized waveform in both recognizers.
  return { text, pcm, samples: Float32Array.from(pcm, (x) => x / 32768) };
});
type Fixture = (typeof fixtures)[number];
type Engine = "nemotron" | "whisper";

async function recognize(engine: Engine, fixture: Fixture) {
  if (engine === "whisper") {
    const end = performance.now(); // Whole clip is available at the final sample.
    const { result, isAborted } = await whisperCtx.transcribeData(
      fixture.pcm.buffer,
      {
        language: "en",
        temperature: 0,
        maxThreads: 4,
      },
    ).promise;
    assert(!isAborted);
    return { text: String(result ?? "").trim(), end };
  }
  const stream = nemotron.createStream();
  const started = performance.now();
  const end = started + (1000 * fixture.samples.length) / sampleRate;
  for (let i = 0; i < fixture.samples.length; i += 2560) {
    const samples = fixture.samples.subarray(i, i + 2560);
    const due = started + (1000 * (i + samples.length)) / sampleRate;
    const wait = due - performance.now();
    if (wait > 0) await delay(Math.ceil(wait));
    stream.acceptWaveform({ samples, sampleRate });
    while (nemotron.isReady(stream)) nemotron.decode(stream);
  }
  // The known end of the synthetic clip permits an immediate decoder flush.
  stream.acceptWaveform({
    samples: new Float32Array(sampleRate / 2),
    sampleRate,
  });
  stream.inputFinished();
  while (nemotron.isReady(stream)) nemotron.decode(stream);
  return { text: String(nemotron.getResult(stream).text).trim(), end };
}

async function reply(text: string) {
  const started = performance.now();
  const response = await fetch(`${base}/v1/chat/completions`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    signal: AbortSignal.timeout(30000),
    body: JSON.stringify({
      model: "local-qwen",
      messages: [
        {
          role: "system",
          content:
            "Ask one short clarifying question about the request, in at most ten words. Never claim to have accessed or changed a record.",
        },
        { role: "user", content: text },
      ],
      temperature: 0,
      seed: 1,
      max_tokens: 64,
      stream: true,
      cache_prompt: false,
    }),
  });
  assert(
    response.ok && response.body,
    `llama-server returned ${response.status}`,
  );
  let first = 0;
  let content = "";
  let finished = false;
  for await (const line of createInterface({
    input: Readable.from(response.body),
    crlfDelay: Infinity,
  })) {
    if (!line.startsWith("data:")) continue;
    const data = line.slice(5).trim();
    if (data === "[DONE]") break;
    const choice = JSON.parse(data).choices?.[0];
    const token = choice?.delta?.content;
    if (typeof token === "string" && token.length) {
      if (!first && token.trim()) first = performance.now();
      content += token;
    }
    if (choice?.finish_reason === "stop") finished = true;
  }
  assert(finished && first && content.trim(), "Incomplete model reply");
  return {
    content: content.trim(),
    firstMs: first - started,
    completeMs: performance.now() - started,
  };
}

const normalized = (s: string) =>
  s
    .toLowerCase()
    .replace(/[^a-z0-9 ]/g, "")
    .trim()
    .replace(/\s+/g, " ");
async function turn(engine: Engine, fixture: Fixture) {
  const { text, end } = await recognize(engine, fixture);
  const stt = performance.now() - end;
  assert(text.length, `Empty ${engine} recognition`);
  const answer = await reply(text);
  const speak = performance.now();
  let firstAudio = 0;
  const audio = await tts.generateAsync({
    text: answer.content,
    sid: 0,
    speed: 1,
    onProgress: ({ samples }: { samples: Float32Array }) => {
      if (!firstAudio && samples.length) firstAudio = performance.now();
      return 1;
    },
  });
  assert(
    firstAudio &&
      audio.samples.some((sample: number) => Math.abs(sample) > 0.001),
    "Missing synthesized audio",
  );
  return {
    engine,
    fixture: fixtures.indexOf(fixture),
    exactTranscript: normalized(text) === normalized(fixture.text),
    sttFinalMs: roundMs(stt),
    llmFirstTextMs: roundMs(answer.firstMs),
    llmCompleteMs: roundMs(answer.completeMs),
    ttsFirstAudioMs: roundMs(firstAudio - speak),
    clipEndToAudioMs: roundMs(firstAudio - end),
  };
}

const engines: Engine[] = ["nemotron", "whisper"];
const rows: Awaited<ReturnType<typeof turn>>[] = [];
try {
  const warmup = fixtures[0];
  assert(warmup);
  for (const engine of engines) await turn(engine, warmup);
  for (let i = 0; i < rounds; i++) {
    for (const [j, fixture] of fixtures.entries()) {
      for (const engine of (i + j) % 2 ? engines.toReversed() : engines)
        rows.push(await turn(engine, fixture));
    }
    console.log(`Measured round ${i + 1}/${rounds}`);
  }
} finally {
  await whisperCtx.release();
}
const metrics = [
  "sttFinalMs",
  "llmFirstTextMs",
  "llmCompleteMs",
  "ttsFirstAudioMs",
  "clipEndToAudioMs",
] as const;
const summary = Object.fromEntries(
  engines.map((engine) => {
    const trials = rows.filter((row) => row.engine === engine);
    return [
      engine,
      {
        count: trials.length,
        exactTranscripts: trials.filter((row) => row.exactTranscript).length,
        ...Object.fromEntries(
          metrics.map((metric) => {
            const sorted = trials
              .map((row) => row[metric])
              .sort((a, b) => a - b);
            const percentile = (q: number) =>
              sorted[Math.ceil(sorted.length * q) - 1];
            return [metric, { p50: percentile(0.5), p95: percentile(0.95) }];
          }),
        ),
      },
    ];
  }),
);
const report = {
  capturedAt: new Date().toISOString(),
  hardware: {
    cpu: cpus()[0]?.model.trim(),
    gpu,
    driver,
    windows: release(),
    node: process.version,
  },
  models: {
    nemotron: "0.6B int8 160 ms CPU",
    whisper: "base.en Vulkan0",
    llm: "Qwen3.5-9B Q4_K_M llama.cpp b12818 Vulkan0",
    tts: "Kokoro en v0.19 int8 CPU",
    sherpa: sherpa.version,
    onnxruntime: sherpa.onnxruntimeVersion,
  },
  protocol: {
    rounds,
    warmupTurnsPerEngine: 1,
    sampleRate,
    fixtures: fixtures.map(({ text, pcm }, i) => ({
      text,
      speakerId: i % 2,
      samples: pcm.length,
      pcmSha256: createHash("sha256")
        .update(Buffer.from(pcm.buffer))
        .digest("hex"),
    })),
    timing:
      "Resident models. Known clip boundary, sequential completed reply then TTS, loopback HTTP included. No VAD, tool execution, browser transport or playback. Nearest-rank percentiles.",
  },
  summary,
  rows,
};
const output = resolve(cache, "results.json");
const temporary = `${output}.${process.pid}.tmp`;
writeFileSync(temporary, `${JSON.stringify(report, null, 2)}\n`);
renameSync(temporary, output);
console.log(summary, output);
