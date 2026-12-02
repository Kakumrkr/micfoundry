import { createRequire } from "node:module";
import { resolve } from "node:path";

export async function localSpeech({ lexicon } = {}) {
  const asset = (...parts) => resolve(".notes/bench", ...parts);
  const require = createRequire(asset("package.json"));
  const whisper = await require("@fugood/whisper.node").initWhisper(
    {
      filePath: asset("ggml-base.en.bin"),
      useGpu: true,
    },
    "vulkan",
  );
  const voice = (name) => asset("kokoro-int8-en-v0_19", name);
  const sherpa = require("sherpa-onnx-node");
  const tts = new sherpa.OfflineTts({
    model: {
      kokoro: {
        model: voice("model.int8.onnx"),
        voices: voice("voices.bin"),
        tokens: voice("tokens.txt"),
        lexicon: lexicon ?? asset("lexicon-en-us.txt"),
      },
      provider: "cpu",
      numThreads: 4,
    },
    maxNumSentences: 1,
  });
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
    async synthesize(text, signal, firstAudio) {
      signal.throwIfAborted();
      const audio = await tts.generateAsync({
        // Kokoro's English lexicon skips words with double quotes attached.
        text: text.replace(/["“”]/g, ""),
        sid: 0,
        speed: 1,
        onProgress({ samples }) {
          if (signal.aborted) return false;
          if (samples.length) firstAudio?.();
          return true;
        },
      });
      signal.throwIfAborted();
      if (audio.sampleRate !== 24000 || !audio.samples.length)
        throw new Error("Invalid speech output");
      return Int16Array.from(audio.samples, (x) =>
        Math.round(Math.max(-1, Math.min(1, x)) * 32767),
      );
    },
  };
}

export function localDetector() {
  const asset = (...parts) => resolve(".notes/bench", ...parts);
  const require = createRequire(asset("package.json"));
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
