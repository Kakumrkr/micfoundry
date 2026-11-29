import { createRequire } from "node:module";
import { resolve } from "node:path";
import { localModel, runTextTurn } from "../dist/index.js";

export async function localSpeech(endpoint) {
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
  const model = localModel({ endpoint, model: "local-qwen", policy });
  return {
    policy,
    async reply(samples) {
      const { result, isAborted } = await whisper.transcribeData(
        samples.buffer,
        {
          language: "en",
          temperature: 0,
          maxThreads: 4,
        },
      ).promise;
      if (isAborted || !result?.trim()) throw new Error("No transcript");
      const answer = await runTextTurn({
        turnId: crypto.randomUUID(),
        model,
        tools: [],
        spokenReply: true,
        conversation: [{ role: "user", content: result.trim() }],
        send: () => {
          throw new Error("Demo has no host actions");
        },
      });
      if (answer.kind !== "reply") throw new Error("Expected a spoken reply");
      const audio = await tts.generateAsync({
        text: answer.text,
        sid: 0,
        speed: 1,
      });
      if (audio.sampleRate !== 24000 || !audio.samples.length)
        throw new Error("Invalid speech output");
      return Int16Array.from(audio.samples, (x) =>
        Math.round(Math.max(-1, Math.min(1, x)) * 32767),
      );
    },
  };
}
