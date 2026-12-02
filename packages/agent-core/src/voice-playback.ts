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
    async play(
      active: Recording,
      chunks: AsyncIterable<Int16Array> | Iterable<Int16Array>,
      stage: "filler-first-audio" | "reply-first-audio",
      onStart?: () => void,
    ) {
      const signal = active.controller.signal;
      let release: (() => void) | undefined;
      let complete = false;
      let first = true;
      let frame = new Int16Array(480);
      let filled = 0;
      let playoutEnd = 0;
      async function capture() {
        signal.throwIfAborted();
        await source.captureFrame(new AudioFrame(frame, 24000, 1, 480));
        signal.throwIfAborted();
        // LiveKit's queue estimate can fall behind when generation pauses between chunks.
        playoutEnd = Math.max(playoutEnd, performance.now()) + frame.length / 24;
        if (first) mark(active, stage);
        first = false;
        frame = new Int16Array(480);
        filled = 0;
      }
      try {
        for await (const samples of chunks) {
          if (!samples.length) continue;
          if (!release) {
            onStart?.();
            const previous = playback;
            playback = new Promise<void>((resolve) => { release = resolve; });
            await previous;
            signal.throwIfAborted();
            playing = active;
          }
          for (let offset = 0; offset < samples.length;) {
            const count = Math.min(frame.length - filled, samples.length - offset);
            frame.set(samples.subarray(offset, offset + count), filled);
            filled += count;
            offset += count;
            if (filled === frame.length) await capture();
          }
        }
        if (!release) return false;
        if (filled) await capture();
        await delay(Math.max(0, source.queuedDuration, playoutEnd - performance.now()), undefined, { signal });
        await source.waitForPlayout();
        signal.throwIfAborted();
        complete = true;
        return true;
      } finally {
        if (release) {
          try {
            if (!complete) {
              source.clearQueue();
              await source.waitForPlayout();
            }
          } finally {
            playing = undefined;
            release();
          }
        }
      }
    },
  };
}
