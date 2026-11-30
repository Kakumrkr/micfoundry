import { AudioFrame, AudioSource } from "@livekit/rtc-node";
import { setTimeout as delay } from "node:timers/promises";
import { mark, type Recording } from "./voice-recording.js";

export function createVoicePlayback() {
  const source = new AudioSource(24000, 1, 120);
  let playing: Recording | undefined;
  let playback = Promise.resolve();

  return {
    source,
    interrupt(active: Recording) {
      if (playing === active) source.clearQueue();
    },
    async close() {
      await playback;
      await source.close();
    },
    play(
      active: Recording,
      samples: Int16Array,
      stage: "filler-first-audio" | "reply-first-audio",
    ) {
      const signal = active.controller.signal;
      const played = playback.then(async () => {
        signal.throwIfAborted();
        playing = active;
        try {
          for (let i = 0; i < samples.length; i += 480) {
            signal.throwIfAborted();
            const data = new Int16Array(480);
            data.set(samples.subarray(i, i + 480));
            await source.captureFrame(new AudioFrame(data, 24000, 1, 480));
            if (i === 0) mark(active, stage);
          }
          await delay(Math.max(0, source.queuedDuration), undefined, {
            signal,
          });
        } finally {
          if (signal.aborted) source.clearQueue();
          await source.waitForPlayout();
          playing = undefined;
        }
      });
      playback = played.catch(() => {});
      return played;
    },
  };
}
