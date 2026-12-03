import { openDeepgramTranscription } from "./cloud-recognition.mjs";

export function deepgramSpeech({ apiKey, transport = fetch, Socket = WebSocket, onRecognitionSamples }) {
  const policy = Object.freeze({ trainsOnData: false, retainsData: false });
  const openTranscription = (signal) => openDeepgramTranscription(apiKey, Socket, signal, onRecognitionSamples);
  return {
    policy,
    openTranscription,
    async transcribe(samples, signal) {
      const listen = openTranscription(signal);
      listen.push(samples);
      return listen.finish();
    },
    async *synthesize(text, signal) {
      if (text.length > 2_000) throw new Error("Voice reply exceeds demo limit");
      const url = new URL("https://api.deepgram.com/v1/speak");
      url.search = new URLSearchParams({
        model: "aura-2-asteria-en", encoding: "linear16", sample_rate: "24000",
        container: "none", mip_opt_out: "true",
      });
      const request = new Request(url, {
        method: "POST", redirect: "error",
        headers: { authorization: `Token ${apiKey}`, "content-type": "application/json" },
        body: JSON.stringify({ text }),
        signal: AbortSignal.any([signal, AbortSignal.timeout(12_000)]),
      });
      const response = await transport(request);
      if (!response.ok) {
        await response.body?.cancel();
        throw new Error(`Deepgram returned HTTP ${response.status}`);
      }
      if (!response.body || !response.headers.get("content-type")?.startsWith("audio/")) {
        await response.body?.cancel();
        throw new Error("Invalid speech content type");
      }
      const reader = response.body.getReader();
      let bytes = 0;
      let extra = Buffer.alloc(0);
      const abort = () => void reader.cancel().catch(() => {});
      request.signal.addEventListener("abort", abort, { once: true });
      try {
        request.signal.throwIfAborted();
        for (let packet = await reader.read(); !packet.done; packet = await reader.read()) {
          request.signal.throwIfAborted();
          bytes += packet.value.byteLength;
          if (bytes > 24_000 * 2 * 60) throw new Error("Voice reply exceeds demo limit");
          const data = Buffer.concat([extra, packet.value]);
          const samples = new Int16Array(Math.floor(data.length / 2));
          for (let i = 0; i < samples.length; i++) samples[i] = data.readInt16LE(i * 2);
          extra = data.subarray(samples.length * 2);
          if (samples.length) yield samples;
        }
        request.signal.throwIfAborted();
        if (!bytes || extra.length) throw new Error("Invalid speech output");
      } finally {
        request.signal.removeEventListener("abort", abort);
        await reader.cancel().catch(() => {});
      }
    },
  };
}
