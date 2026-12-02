import type { JsonObject, TurnStatus, UiResult, WorkerPacket } from "@voice-toolkit/browser-sdk/protocol";
import { setTimeout as delay } from "node:timers/promises";
import type { Conversation } from "./conversation.js";
import type { createVoicePlayback } from "./voice-playback.js";
import { mark, type Recording } from "./voice-recording.js";
import type { VoiceTurn } from "./voice-turn.js";

export async function respondToTurn(
  active: Recording,
  input: Int16Array | string,
  { reply, trace, fillerAudio, conversation, playback, publish, invokeUi }: {
    reply(samples: Int16Array, turn: VoiceTurn): AsyncIterable<Int16Array>;
    trace: boolean;
    fillerAudio: Int16Array | undefined;
    conversation: Conversation;
    playback: ReturnType<typeof createVoicePlayback>;
    publish(packet: WorkerPacket): Promise<void>;
    invokeUi(name: string, input: JsonObject): Promise<UiResult>;
  },
): Promise<Exclude<TurnStatus, "interrupted">> {
  const signal = active.controller.signal;
  const recognition = active.recognition;
  if (!recognition && typeof input !== "string" && !input.some((x) => Math.abs(x) > 80)) return "silence";
  const transcript = recognition?.finish();
  void transcript?.catch(() => {});
  const screenTimeout = new AbortController();
  const screenSignal = AbortSignal.any([signal, screenTimeout.signal]);
  let timer: ReturnType<typeof setTimeout> | undefined;
  let heard = false;
  let readBackPlayed: (() => void) | undefined;
  try {
    const screen = active.hasScreen
      ? await active.screen
      : await Promise.race([
          active.screen,
          delay(600, {}, { signal: screenSignal }),
        ]);
    screenTimeout.abort();
    signal.throwIfAborted();
    const chunks = reply(typeof input === "string" ? new Int16Array() : input, {
      id: active.id,
      screen,
      signal,
      conversation,
      onReadBackPlayed: (callback) => {
        readBackPlayed = callback;
      },
      ...(typeof input === "string" && { text: input }),
      ...(transcript && { transcribe: () => transcript }),
      ...(trace && {
        mark: (stage, startedAt, promptTokens) => mark(active, stage, startedAt, undefined, promptTokens),
      }),
      async emit(event) {
        signal.throwIfAborted();
        await publish({ ...event, turn: active.id });
        if (event.type === "caption" && event.role === "user") heard = true;
        if (
          event.type === "caption" &&
          event.role === "user" &&
          timer === undefined &&
          fillerAudio?.length &&
          !signal.aborted
        ) {
          timer = setTimeout(() => {
            void playback.play(active, [fillerAudio], "filler-first-audio").catch(
              () => {},
            );
          }, 650);
        }
      },
      invokeUi,
    });
    const played = await playback.play(active, chunks, "reply-first-audio", () => clearTimeout(timer));
    signal.throwIfAborted();
    if (!played) return heard ? "done" : "silence";
    readBackPlayed?.();
    mark(active, "playout-end");
    return "done";
  } finally {
    screenTimeout.abort();
    clearTimeout(timer);
  }
}
