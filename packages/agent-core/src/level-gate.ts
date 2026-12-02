import type { SpeechDetector } from "./voice-turn.js";

const rate = 16_000;
const preRoll = rate * 0.3;
const endpoint = rate * 0.4;
const maxTurn = rate * 30;
const thresholdSquared = 350 ** 2;

export function createLevelGate(): SpeechDetector {
  let dropped = 0;
  let buffered = 0;
  let duration = 0;
  let before: Int16Array[] = [];
  let quiet: Int16Array[] = [];
  function reset() {
    before = [];
    quiet = [];
    dropped = buffered = duration = 0;
  }
  return {
    reset,
    accept(frame) {
      if (!frame.length) return;
      const power = frame.reduce((sum, sample) => sum + sample ** 2, 0);
      const voiced = power >= thresholdSquared * frame.length;
      if (!duration && !voiced) {
        before.push(frame.slice());
        buffered += frame.length;
        while (before[0] && buffered > preRoll) {
          const first = before[0];
          const excess = buffered - preRoll;
          if (first.length > excess) {
            before[0] = first.subarray(excess);
            buffered -= excess;
          } else {
            buffered -= first.length;
            before.shift();
          }
        }
        return;
      }
      const started = duration === 0;
      duration += frame.length;
      const audio = voiced ? [...before, ...quiet, frame] : undefined;
      if (voiced) {
        dropped = buffered = 0;
        before = [];
        quiet = [];
      } else {
        dropped += frame.length;
        quiet.push(frame.slice());
      }
      if (dropped >= endpoint || duration >= maxTurn) {
        const trailingMs = dropped / (rate / 1000);
        reset();
        return { started, ...(audio && { audio }), ended: { trailingMs } };
      }
      if (audio) return { started, audio };
    },
  };
}
