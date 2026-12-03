import type { VoiceTransport } from "./client-types.js";
import {
  type BrowserPacket,
  encodePacket,
  readBrowserPacket,
  type WorkerPacket,
} from "./protocol.js";

export type ReplayFrame =
  | { atMs: number; packet: WorkerPacket }
  | { atMs: number; audio: string };

export interface ReplayExchange {
  request: BrowserPacket;
  frames: readonly ReplayFrame[];
}

export type ReplayRecording =
  | readonly ReplayExchange[]
  | { readonly version: 1; readonly exchanges: readonly ReplayExchange[] }
  | ((packet: BrowserPacket, signal: AbortSignal) => Promise<readonly ReplayFrame[]>);

function correlate(worker: WorkerPacket, recorded: BrowserPacket, live: BrowserPacket): WorkerPacket {
  if (worker.type === "receipt" || worker.type === "hands-free-idle")
    return worker.id === recorded.id ? { ...worker, id: live.id } : worker;
  const from = "turn" in recorded ? recorded.turn : recorded.id;
  const to = "turn" in live ? live.turn : live.id;
  return worker.turn === from ? { ...worker, turn: to } : worker;
}

function pause(ms: number, signal: AbortSignal) {
  return new Promise<void>((resolve, reject) => {
    signal.throwIfAborted();
    const timer = setTimeout(() => {
      signal.removeEventListener("abort", cancel);
      resolve();
    }, ms);
    function cancel() {
      clearTimeout(timer);
      reject(signal.reason);
    }
    signal.addEventListener("abort", cancel, { once: true });
  });
}

/** Play a captured worker exchange from its original offsets on each browser request. */
export function createReplayTransport(recording: ReplayRecording, options: {
  playAudio?: (source: string, signal: AbortSignal) => void;
} = {}): VoiceTransport {
  return {
    async open({ signal, receive }) {
      signal.throwIfAborted();
      let cursor = 0;
      function framesFor(packet: BrowserPacket) {
        if (typeof recording === "function") return recording(packet, signal);
        const saved = "exchanges" in recording;
        if (saved && recording.version !== 1) throw new Error("Unsupported replay recording");
        if (saved && packet.type === "ready")
          return [{ atMs: 0, packet: { type: "receipt", id: packet.id, status: "ready" } }] satisfies ReplayFrame[];
        const exchange = (saved ? recording.exchanges : recording)[cursor];
        if (!exchange || exchange.request.type !== packet.type ||
            (exchange.request.type === "typed" && packet.type === "typed" &&
              exchange.request.text !== packet.text))
          throw new Error("Browser request does not match recording");
        cursor++;
        return exchange.frames.map((frame) => "packet" in frame
          ? { ...frame, packet: correlate(frame.packet, exchange.request, packet) }
          : frame);
      }
      return {
        microphone() {},
        async send(bytes) {
          const packet = readBrowserPacket(bytes);
          if (!packet) throw new Error("Invalid replay request");
          signal.throwIfAborted();
          const frames = await framesFor(packet);
          const started = performance.now();
          for (const frame of frames) {
            const remaining = frame.atMs - (performance.now() - started);
            if (remaining > 0) await pause(remaining, signal);
            signal.throwIfAborted();
            if ("packet" in frame) {
              receive(encodePacket(frame.packet));
            } else if (options.playAudio) {
              options.playAudio(frame.audio, signal);
            } else {
              const audio = new Audio(frame.audio);
              const stop = () => audio.pause();
              signal.addEventListener("abort", stop, { once: true });
              audio.addEventListener("ended", () => signal.removeEventListener("abort", stop), { once: true });
              void audio.play().catch(() => signal.removeEventListener("abort", stop));
            }
          }
        },
      };
    },
  };
}
