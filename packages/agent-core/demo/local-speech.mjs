import { createRequire } from "node:module";
import { resolve } from "node:path";
import { addAbortSignal, Readable } from "node:stream";

const asset = (...parts) => resolve(".notes/bench", ...parts);
const require = createRequire(asset("package.json"));

export const replyTts = Object.freeze({ model: "kitten-nano-en-v0_8-fp32", threads: 8 });

function createTts(kind, directory, model, numThreads, lexicon = asset("lexicon-en-us.txt"), load = require) {
  const voice = (name) => asset(directory, name);
  const { OfflineTts } = load("sherpa-onnx-node");
  return new OfflineTts({
    model: {
      [kind]: {
        model: voice(model),
        voices: voice("voices.bin"),
        tokens: voice("tokens.txt"),
        lexicon,
      },
      provider: "cpu",
      numThreads,
    },
    maxNumSentences: 1,
  });
}

export function createKokoro({ lexicon, numThreads = 4 } = {}) {
  return createTts("kokoro", "kokoro-int8-en-v0_19", "model.int8.onnx", numThreads, lexicon);
}

export function trimSpeechLeadIn(samples) {
  const samplesPerMs = 24;
  const onset = samples.subarray(0, 100 * samplesPerMs)
    .findIndex((sample) => Math.abs(sample) >= 0.001);
  return samples.subarray(Math.max(0, onset - 25 * samplesPerMs));
}

export async function localSpeech({ lexicon, bindings } = {}) {
  const load = bindings ? createRequire(resolve(bindings, "package.json")) : require;
  const whisper = await load("@fugood/whisper.node").initWhisper(
    { filePath: asset("ggml-base.en.bin"), useGpu: true },
    "vulkan",
  );
  const tts = createTts("kitten", replyTts.model, "model.fp32.onnx", replyTts.threads, lexicon, load);
  const policy = Object.freeze({ trainsOnData: false, retainsData: false });
  return {
    policy,
    async transcribe(samples, signal) {
      signal.throwIfAborted();
      const { promise, stop } = whisper.transcribeData(samples.buffer, {
        language: "en",
        temperature: 0,
        maxThreads: 4,
      });
      const onAbort = () => void stop().catch(() => {});
      signal.addEventListener("abort", onAbort, { once: true });
      try {
        const { result, isAborted } = await promise;
        signal.throwIfAborted();
        return isAborted ? "" : (result ?? "");
      } finally {
        signal.removeEventListener("abort", onAbort);
      }
    },
    async *synthesize(text, signal) {
      signal.throwIfAborted();
      const chunks = addAbortSignal(signal, new Readable({ objectMode: true, read() {} }));
      const pcm = (samples) => Int16Array.from(samples, (x) =>
        Math.round(Math.max(-1, Math.min(1, x)) * 32767),
      );
      let offset = 0;
      function push(samples) {
        chunks.push(pcm(offset ? samples : trimSpeechLeadIn(samples)));
        offset += samples.length;
      }
      void tts.generateAsync({
        // The English lexicon skips words with double quotes attached.
        text: text.replace(/["“”]/g, ""),
        sid: 0,
        speed: 1,
        onProgress({ samples }) {
          if (chunks.destroyed) return false;
          if (samples.length) push(samples);
          return true;
        },
      }).then((audio) => {
        if (chunks.destroyed) return;
        if (audio.sampleRate !== 24000 || !audio.samples.length) {
          chunks.destroy(new Error("Invalid speech output"));
          return;
        }
        if (offset < audio.samples.length) push(audio.samples.subarray(offset));
        chunks.push(null);
      }, (error) => chunks.destroy(error));
      yield* chunks;
    },
  };
}

export function localDetector() {
  const { Vad } = require("sherpa-onnx-node");
  const vad = new Vad(
    {
      sileroVad: {
        model: asset("silero_vad.onnx"),
        threshold: 0.5,
        minSpeechDuration: 0.128,
        minSilenceDuration: 0.45,
        maxSpeechDuration: 31,
        windowSize: 512,
      },
      sampleRate: 16000,
      numThreads: 1,
      provider: "cpu",
    },
    32,
  );
  let received = 0;
  let start = 0;
  let talking = false;
  return {
    accept(samples) {
      received += samples.length;
      vad.acceptWaveform(Float32Array.from(samples, (value) => value / 32768));
      const started = !talking && vad.isDetected();
      if (started) {
        start = received;
        talking = true;
      }
      const capped = talking && received - start >= 30 * 16000;
      if (capped && vad.isEmpty()) vad.flush();
      if (vad.isEmpty()) return started ? { started } : undefined;
      const segment = vad.front(false);
      const trailingMs = Math.max(
        0,
        (received - segment.start - segment.samples.length) / 16,
      );
      const ended = {
        samples: Int16Array.from(segment.samples, (value) =>
          Math.round(value * 32768),
        ),
        trailingMs,
      };
      vad.pop();
      talking = false;
      return { started, ended };
    },
    reset() {
      vad.reset();
      talking = false;
      received = 0;
    },
  };
}
