import {
  EncryptionType,
  AudioFrame,
  AudioSource,
  AudioStream,
  LocalAudioTrack,
  Room,
  RoomEvent,
  TrackKind,
  TrackPublishOptions,
} from "@livekit/rtc-node";
import { setTimeout as delay } from "node:timers/promises";

export async function joinVoiceRoom(options: {
  url: string;
  token: string;
  listener: string;
  reply: (samples: Int16Array) => Promise<Int16Array>;
}) {
  const room = new Room();
  const source = new AudioSource(24000, 1);
  let stream: AudioStream | undefined;
  let frames: Int16Array[] | undefined;
  let busy = false;
  let count = 0;
  let generation = 0;
  const reset = () => {
    generation++;
    if (source.queuedDuration > 0) source.clearQueue();
    frames = undefined;
    count = 0;
    stream?.close();
    stream = undefined;
  };
  room.on(RoomEvent.ParticipantDisconnected, (p) => {
    if (p.identity === options.listener) reset();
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
        if (!frames || stream !== input) continue;
        count += frame.data.length;
        if (count > 16000 * 31) frames = undefined;
        else frames.push(frame.data.slice());
      }
    })().catch(() => {
      if (stream === input) reset();
    });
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
  async function control(payload: string) {
    if (payload === "ready") return stream ? "ready" : "waiting";
    if (busy || !stream) throw new Error("Voice worker unavailable");
    if (payload === "start") {
      count = 0;
      frames = [];
      return "recording";
    }
    if (payload !== "finish" || !frames) throw new Error("No active turn");
    busy = true;
    const turn = generation;
    try {
      await delay(150); // The control channel can overtake the final RTP packets.
      if (!frames || generation !== turn) throw new Error("Recording ended");
      const samples = new Int16Array(count);
      let offset = 0;
      for (const frame of frames) {
        samples.set(frame, offset);
        offset += frame.length;
      }
      frames = undefined;
      if (!samples.some((x) => Math.abs(x) > 80)) return "No speech detected";
      const reply = await options.reply(samples);
      for (let i = 0; i < reply.length && generation === turn; i += 480) {
        const data = new Int16Array(480);
        data.set(reply.subarray(i, i + 480));
        await source.captureFrame(new AudioFrame(data, 24000, 1, 480));
      }
      if (turn === generation) await source.waitForPlayout();
      return "Ready";
    } finally {
      frames = undefined;
      busy = false;
    }
  }
  room.on(RoomEvent.DataReceived, (data, participant, _kind, topic) => {
    if (
      participant?.identity !== options.listener ||
      topic !== "ptt" ||
      data.length > 80
    )
      return;
    const [id, command] = new TextDecoder().decode(data).split(" ");
    if (!id || !command || !/^[0-9a-f-]{36}$/.test(id)) return;
    void control(command)
      .catch(() => "Turn failed. Try again.")
      .then((status) =>
        local.publishData(new TextEncoder().encode(`${id} ${status}`), {
          topic: "ptt",
          reliable: true,
          destination_identities: [options.listener],
        }),
      )
      .catch(() => {});
  });
  return async () => {
    reset();
    await room.disconnect();
    await source.close();
  };
}
