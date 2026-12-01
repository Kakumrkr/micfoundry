import {
  AudioStream,
  EncryptionType,
  LocalAudioTrack,
  Room,
  RoomEvent,
  TrackKind,
  TrackPublishOptions,
} from "@livekit/rtc-node";
import {
  type BrowserPacket,
  encodePacket,
  type JsonObject,
  readBrowserPacket,
  type Receipt,
  type TurnStatus,
  type UiResult,
  voiceTopic,
  type WorkerPacket,
} from "@voice-toolkit/browser-sdk/protocol";
import { randomUUID } from "node:crypto";
import { setTimeout as delay } from "node:timers/promises";
import { createConversation, localConversationBudget } from "./conversation.js";
import { createVoicePlayback } from "./voice-playback.js";
import {
  buildTrace,
  mark,
  newRecording,
  type Recording,
  type VoiceLatencyTrace,
} from "./voice-recording.js";
import type { SpeechDetector, VoiceTurn } from "./voice-turn.js";

export {
  createVoiceReply,
  type SpeechDetector,
  type VoiceSpeech,
  type VoiceTurn,
} from "./voice-turn.js";

export type { VoiceLatencyTrace } from "./voice-recording.js";

export async function joinVoiceRoom(options: {
  url: string;
  token: string;
  listener: string;
  budgetTokens?: number;
  reply: (samples: Int16Array, turn: VoiceTurn) => Promise<Int16Array>;
  detector?: SpeechDetector;
  filler?: Int16Array;
  trace?: (trace: VoiceLatencyTrace) => void;
  onSessionEnd?: () => void;
}) {
  const conversation = createConversation({ budgetTokens: options.budgetTokens ?? localConversationBudget });
  const room = new Room();
  const playback = createVoicePlayback();
  let stream: AudioStream | undefined;
  let recording: Recording | undefined;
  let handsFree = false;
  const pending = new Map<string, (result: UiResult) => void>();

  function retire(active: Recording, status: TurnStatus) {
    if (recording !== active) return;
    if (status === "interrupted") mark(active, "interrupted");
    recording = undefined;
    active.controller.abort();
    playback.interrupt(active);
    try {
      options.trace?.(buildTrace(active, status));
    } catch {
      // A trace sink failure must leave the room usable.
    }
    if (active.automatic)
      void publish({ type: "turn-end", turn: active.id, status }).catch(
        () => {},
      );
  }

  function reset() {
    if (recording) retire(recording, "interrupted");
    options.detector?.reset();
    stream?.close();
    stream = undefined;
  }

  room.on(RoomEvent.ParticipantDisconnected, (participant) => {
    if (participant.identity !== options.listener) return;
    handsFree = false;
    reset();
    conversation.clear();
    options.onSessionEnd?.();
  });
  room.on(RoomEvent.Disconnected, () => {
    reset();
    conversation.clear();
    options.onSessionEnd?.();
  });
  room.on(RoomEvent.TrackSubscribed, (track, _pub, participant) => {
    if (
      track.kind !== TrackKind.KIND_AUDIO ||
      participant.identity !== options.listener
    )
      return;
    reset();
    const input = new AudioStream(track, 16000, 1);
    stream = input;
    void (async () => {
      for await (const frame of input) {
        if (stream !== input) break;
        if (handsFree) detect(frame.data);
        else if (recording?.frames) {
          recording.count += frame.data.length;
          if (recording.count > 16000 * 31) recording.frames = undefined;
          else recording.frames.push(frame.data.slice());
        }
      }
    })()
      .finally(() => {
        if (stream === input) reset();
      })
      .catch(() => {});
  });

  let local: Room["localParticipant"];
  async function close() {
    reset();
    conversation.clear();
    try {
      await room.disconnect();
    } finally {
      await playback.close();
    }
  }
  try {
    await room.connect(options.url, options.token, {
      autoSubscribe: true,
      dynacast: false,
      e2ee: {
        encryptionType: EncryptionType.NONE,
        keyProviderOptions: {
          ratchetSalt: new Uint8Array(16),
          ratchetWindowSize: 16,
          failureTolerance: -1,
        },
      },
    });
    local = room.localParticipant;
    if (!local) throw new Error("Missing local participant");
    await local.publishTrack(
      LocalAudioTrack.createAudioTrack("reply", playback.source),
      new TrackPublishOptions(),
    );
  } catch (error) {
    await close().catch(() => {});
    throw error;
  }
  async function publish(packet: WorkerPacket) {
    if (!local) throw new Error("Voice room is closed");
    await local.publishData(encodePacket(packet), {
      topic: voiceTopic,
      reliable: true,
      destination_identities: [options.listener],
    });
  }

  async function invokeUi(
    active: Recording,
    name: string,
    input: JsonObject,
  ): Promise<UiResult> {
    const signal = active.controller.signal;
    signal.throwIfAborted();
    const id = randomUUID();
    let timer: ReturnType<typeof setTimeout> | undefined;
    let onAbort: (() => void) | undefined;
    try {
      return await new Promise<UiResult>((resolve) => {
        onAbort = () => resolve({ ok: false });
        signal.addEventListener("abort", onAbort, { once: true });
        timer = setTimeout(onAbort, 5_000);
        pending.set(id, resolve);
        void publish({
          type: "ui-call",
          turn: active.id,
          id,
          name,
          input,
        }).catch(onAbort);
      });
    } finally {
      pending.delete(id);
      clearTimeout(timer);
      if (onAbort) signal.removeEventListener("abort", onAbort);
    }
  }

  async function respond(
    active: Recording,
    input: Int16Array | string,
  ): Promise<Exclude<TurnStatus, "interrupted">> {
    const signal = active.controller.signal;
    if (typeof input !== "string" && !input.some((x) => Math.abs(x) > 80)) return "silence";
    const screenTimeout = new AbortController();
    const screenSignal = AbortSignal.any([signal, screenTimeout.signal]);
    let timer: ReturnType<typeof setTimeout> | undefined;
    let filler: Promise<void> | undefined;
    let heard = false;
    let readBackPlayed: (() => void) | undefined;
    const fillerAudio = active.automatic ? options.filler : undefined;
    try {
      const screen = active.hasScreen
        ? await active.screen
        : await Promise.race([
            active.screen,
            delay(600, {}, { signal: screenSignal }),
          ]);
      screenTimeout.abort();
      signal.throwIfAborted();
      const reply = await options.reply(typeof input === "string" ? new Int16Array() : input, {
        id: active.id,
        screen,
        signal,
        conversation,
        onReadBackPlayed: (callback) => {
          readBackPlayed = callback;
        },
        ...(typeof input === "string" && { text: input }),
        ...(options.trace && {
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
              filler = playback.play(active, fillerAudio, "filler-first-audio").catch(
                () => {},
              );
            }, 650);
          }
        },
        invokeUi: (name, input) => invokeUi(active, name, input),
      });
      clearTimeout(timer);
      await filler;
      signal.throwIfAborted();
      if (!reply.length) return heard ? "done" : "silence";
      await playback.play(active, reply, "reply-first-audio");
      signal.throwIfAborted();
      readBackPlayed?.();
      mark(active, "playout-end");
      return "done";
    } finally {
      screenTimeout.abort();
      clearTimeout(timer);
    }
  }

  function endpoint(active: Recording, trailingMs: number) {
    const now = performance.now();
    active.speechEnd = now - trailingMs;
    mark(active, "speech-end", undefined, active.speechEnd);
    active.processing = true;
  }

  function detect(frame: Int16Array) {
    const event = options.detector?.accept(frame);
    if (!event) return;
    if (event.started) {
      if (recording) retire(recording, "interrupted");
      const active = newRecording(randomUUID(), true, !!options.trace);
      recording = active;
      void publish({ type: "speech-start", turn: active.id }).catch(() =>
        retire(active, "failed"),
      );
    }
    const active = recording;
    if (!event.ended || !active || active.processing) return;
    const { samples, trailingMs } = event.ended;
    endpoint(active, trailingMs);
    mark(active, "endpoint");
    void (async () => {
      await publish({ type: "speech-end", turn: active.id });
      return respond(active, samples);
    })().then(
      (status) => retire(active, status),
      () => retire(active, "failed"),
    );
  }

  async function finish(active: Recording): Promise<Receipt> {
    endpoint(active, 0);
    let status: Exclude<TurnStatus, "interrupted"> = "failed";
    try {
      await delay(150, undefined, { signal: active.controller.signal });
      if (!active.frames) return "failed";
      mark(active, "endpoint");
      const samples = new Int16Array(active.count);
      let offset = 0;
      for (const frame of active.frames) {
        samples.set(frame, offset);
        offset += frame.length;
      }
      active.frames = undefined;
      status = await respond(active, samples);
      return status;
    } finally {
      retire(active, status);
    }
  }

  function beginManualTurn(id: string, screen: JsonObject, typed = false) {
    const active = newRecording(id, false, !!options.trace, typed);
    active.hasScreen = true;
    active.resolveScreen(screen);
    recording = active;
    return active;
  }

  async function control(
    packet: Exclude<BrowserPacket, { type: "ui-result" | "screen" }>,
  ): Promise<Receipt> {
    if (packet.type === "ready")
      return stream && !recording ? "ready" : "waiting";
    if (packet.type === "mode") {
      if (
        packet.handsFree &&
        (!stream || !options.detector || (recording && !handsFree))
      )
        return "failed";
      if (packet.handsFree !== handsFree) {
        if (recording?.automatic || recording?.typed) retire(recording, "interrupted");
        options.detector?.reset();
        handsFree = packet.handsFree;
      }
      return "ready";
    }
    if (packet.type === "typed") {
      if (recording) return "failed";
      const active = beginManualTurn(packet.id, packet.screen, true);
      active.processing = true;
      let status: Exclude<TurnStatus, "interrupted"> = "failed";
      try {
        status = await respond(active, packet.text);
        return status;
      } finally {
        retire(active, status);
      }
    }
    if (!stream || handsFree || recording?.processing) return "failed";
    if (packet.type === "start") {
      if (recording) return "failed";
      beginManualTurn(packet.id, packet.screen);
      return "recording";
    }
    if (recording?.id !== packet.turn) return "failed";
    return finish(recording);
  }

  room.on(RoomEvent.DataReceived, (data, participant, _kind, topic) => {
    if (participant?.identity !== options.listener || topic !== voiceTopic)
      return;
    const packet = readBrowserPacket(data);
    if (!packet) return;
    if (packet.type === "ui-result") {
      if (recording?.id === packet.turn)
        pending.get(packet.id)?.(packet.result);
      return;
    }
    if (packet.type === "screen") {
      const active = recording;
      if (active?.automatic && active.id === packet.turn && !active.hasScreen) {
        active.hasScreen = true;
        mark(active, "screen-round-trip", active.started);
        active.resolveScreen(packet.screen);
      }
      return;
    }
    void control(packet)
      .catch((): Receipt => "failed")
      .then((status) => publish({ type: "receipt", id: packet.id, status }))
      .catch(() => {});
  });
  return close;
}
