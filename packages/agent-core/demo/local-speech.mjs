import { createRequire } from "node:module";
import { resolve } from "node:path";

export async function localSpeech() {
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
        lexicon: asset("lexicon-en-us.txt"),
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
      const { result, isAborted } = await whisper.transcribeData(
        samples.buffer,
        {
          language: "en",
          temperature: 0,
          maxThreads: 4,
        },
      ).promise;
      signal.throwIfAborted();
      return isAborted ? "" : (result ?? "");
    },
    async synthesize(text, signal) {
      const audio = await tts.generateAsync({
        text,
        sid: 0,
        speed: 1,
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
