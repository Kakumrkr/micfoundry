import {
  AudioFrame,
  AudioSource,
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
  type UiResult,
  voiceTopic,
  type WorkerPacket,
} from "@voice-toolkit/browser-sdk/protocol";
import { randomUUID } from "node:crypto";
import { setTimeout as delay } from "node:timers/promises";
import type { VoiceTurn } from "./voice-turn.js";

export {
  createVoiceReply,
  type VoiceSpeech,
  type VoiceTurn,
} from "./voice-turn.js";

type Recording = {
  id: string;
  screen: JsonObject;
  controller: AbortController;
  frames: Int16Array[] | undefined;
  count: number;
};

export async function joinVoiceRoom(options: {
  url: string;
  token: string;
  listener: string;
  reply: (samples: Int16Array, turn: VoiceTurn) => Promise<Int16Array>;
}) {
  const room = new Room();
  const source = new AudioSource(24000, 1);
  let stream: AudioStream | undefined;
  let recording: Recording | undefined;
  let busy = false;
  const pending = new Map<string, (result: UiResult) => void>();

  function reset() {
    recording?.controller.abort();
    recording = undefined;
    if (source.queuedDuration > 0) source.clearQueue();
    stream?.close();
    stream = undefined;
  }

  room.on(RoomEvent.ParticipantDisconnected, (participant) => {
    if (participant.identity === options.listener) reset();
  });
  room.on(RoomEvent.Disconnected, reset);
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
        if (!recording?.frames || stream !== input) continue;
        recording.count += frame.data.length;
        if (recording.count > 16000 * 31) recording.frames = undefined;
        else recording.frames.push(frame.data.slice());
      }
    })()
      .finally(() => {
        if (stream === input) reset();
      })
      .catch(() => {});
  });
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
  const local = room.localParticipant;
  if (!local) throw new Error("Missing local participant");
  await local.publishTrack(
    LocalAudioTrack.createAudioTrack("reply", source),
    new TrackPublishOptions(),
  );

  async function publish(packet: WorkerPacket) {
    await local?.publishData(encodePacket(packet), {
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

  async function finish(active: Recording): Promise<Receipt> {
    busy = true;
    const signal = active.controller.signal;
    try {
      await delay(150, undefined, { signal }); // Control can overtake the final audio packets.
      if (!active.frames) return "failed";
      const samples = new Int16Array(active.count);
      let offset = 0;
      for (const frame of active.frames) {
        samples.set(frame, offset);
        offset += frame.length;
      }
      active.frames = undefined;
      if (!samples.some((x) => Math.abs(x) > 80)) return "silence";
      const reply = await options.reply(samples, {
        id: active.id,
        screen: active.screen,
        signal,
        emit(event) {
          signal.throwIfAborted();
          return publish({ ...event, turn: active.id });
        },
        invokeUi: (name, input) => invokeUi(active, name, input),
      });
      signal.throwIfAborted();
      for (let i = 0; i < reply.length; i += 480) {
        signal.throwIfAborted();
        const data = new Int16Array(480);
        data.set(reply.subarray(i, i + 480));
        await source.captureFrame(new AudioFrame(data, 24000, 1, 480));
      }
      if (!reply.length) return "silence";
      await source.waitForPlayout();
      return "done";
    } finally {
      if (recording === active) recording = undefined;
      active.controller.abort();
      busy = false;
    }
  }

  async function control(
    packet: Exclude<BrowserPacket, { type: "ui-result" }>,
  ): Promise<Receipt> {
    if (packet.type === "ready") return stream && !busy ? "ready" : "waiting";
    if (!stream || busy) return "failed";
    if (packet.type === "start") {
      if (recording) return "failed";
      recording = {
        id: packet.id,
        screen: packet.screen,
        controller: new AbortController(),
        frames: [],
        count: 0,
      };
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
      if (recording?.id === packet.turn && !recording.controller.signal.aborted)
        pending.get(packet.id)?.(packet.result);
      return;
    }
    void control(packet)
      .catch((): Receipt => "failed")
      .then((status) => publish({ type: "receipt", id: packet.id, status }))
      .catch(() => {});
  });
  return async () => {
    reset();
    await room.disconnect();
    await source.close();
  };
}
