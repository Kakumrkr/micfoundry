import { writeFile } from "node:fs/promises";
import { cpus } from "node:os";
import { createKokoro } from "../../packages/agent-core/demo/local-speech.mjs";

const phrases = ["The board is", "The board is called Front", "The board is called Front desk."];
const settings = [1, 2, 4, 6, 8];
const repeats = 3;
const rows = [];
for (const numThreads of settings) {
  const tts = createKokoro({ numThreads });
  await tts.generateAsync({ text: phrases.at(-1), sid: 0, speed: 1 });
  for (const text of phrases) {
    const ttsFirstAudioMs = [];
    for (let trial = 0; trial < repeats; trial++) {
      const start = performance.now();
      let first;
      await tts.generateAsync({
        text, sid: 0, speed: 1,
        onProgress({ samples }) {
          if (samples.length) first ??= performance.now();
        },
      });
      if (first === undefined) throw new Error("Kokoro returned no progress audio");
      ttsFirstAudioMs.push(Math.round(first - start));
    }
    const row = { threads: numThreads, words: text.split(" ").length, ttsFirstAudioMs };
    rows.push(row);
    console.log(row);
  }
}

const output = ".notes/bench/s17-kokoro.json";
const report = { cpu: cpus()[0]?.model.trim(), node: process.version, model: "kokoro-int8-en-v0_19", warmupPerThreadCount: 1, repeats, rows };
await writeFile(output, `${JSON.stringify(report, null, 2)}\n`);
console.log(output);
