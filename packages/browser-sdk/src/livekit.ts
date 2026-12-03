import { createLocalAudioTrack, Room, RoomEvent, Track } from "livekit-client";
import type { LocalAudioTrack, RemoteTrack } from "livekit-client";
import type { VoiceTransport } from "./client.js";
import { voiceTopic } from "./protocol.js";

/** Connect the browser transport using short-lived credentials issued by the host. */
export function createLiveKitTransport(options: {
  getCredentials(signal: AbortSignal): Promise<{ url: string; token: string }>;
  workerIdentity: string;
  audio: HTMLElement;
  onAudioTrack?: (track: MediaStreamTrack, role: "microphone" | "reply") => void;
}): VoiceTransport {
  return {
    async open({ signal, receive, disconnected }) {
      const room = new Room();
      const tracks = new Map<RemoteTrack, HTMLMediaElement>();
      let mic: LocalAudioTrack | undefined;
      function detach(track: RemoteTrack) {
        const element = tracks.get(track);
        if (!element) return;
        track.detach(element);
        element.remove();
        tracks.delete(track);
      }
      function close() {
        mic?.stop();
        for (const track of tracks.keys()) detach(track);
        void room.disconnect().catch(() => {});
      }
      signal.throwIfAborted();
      signal.addEventListener("abort", close, { once: true });
      room
        .on(RoomEvent.DataReceived, (data, sender, _, topic) => {
          if (
            sender?.identity === options.workerIdentity &&
            topic === voiceTopic
          )
            receive(data);
        })
        .on(RoomEvent.TrackSubscribed, (track, _, sender) => {
          if (
            !signal.aborted &&
            sender.identity === options.workerIdentity &&
            track.kind === Track.Kind.Audio &&
            !tracks.has(track)
          ) {
            const element = track.attach();
            tracks.set(track, element);
            options.audio.append(element);
            options.onAudioTrack?.(track.mediaStreamTrack, "reply");
          }
        })
        .on(RoomEvent.TrackUnsubscribed, detach)
        .on(RoomEvent.Disconnected, disconnected)
        .on(RoomEvent.Reconnecting, disconnected);
      try {
        await room.startAudio();
        const { url, token } = await options.getCredentials(signal);
        signal.throwIfAborted();
        await room.connect(url, token);
        signal.throwIfAborted();
        mic = await createLocalAudioTrack({
          echoCancellation: true,
          noiseSuppression: true,
          autoGainControl: true,
        });
        signal.throwIfAborted();
        mic.mediaStreamTrack.enabled = false;
        await room.localParticipant.publishTrack(mic);
        signal.throwIfAborted();
        const microphone = mic;
        options.onAudioTrack?.(microphone.mediaStreamTrack, "microphone");
        return {
          microphone(enabled) {
            microphone.mediaStreamTrack.enabled = enabled && !signal.aborted;
          },
          send(data) {
            signal.throwIfAborted();
            return room.localParticipant.publishData(data, {
              reliable: true,
              destinationIdentities: [options.workerIdentity],
              topic: voiceTopic,
            });
          },
        };
      } catch (error) {
        signal.removeEventListener("abort", close);
        close();
        throw error;
      }
    },
  };
}
