export function openDeepgramTranscription(apiKey, Socket, signal, onSamples) {
  signal.throwIfAborted();
  const url = new URL("wss://api.deepgram.com/v1/listen");
  url.search = new URLSearchParams({
    model: "nova-3", language: "en", encoding: "linear16", sample_rate: "16000",
    channels: "1", mip_opt_out: "true",
  });
  const socket = new Socket(url, { headers: { authorization: `Token ${apiKey}` } });
  const listeners = new AbortController();
  const events = { signal: listeners.signal };
  const result = Promise.withResolvers();
  void result.promise.catch(() => {});
  const pending = [];
  const parts = [];
  let open = false;
  let finishing = false;
  let bytes = 0;
  let timer = setTimeout(() => end(new Error("Speech recognition connection timed out")), 12_000);

  function end(error) {
    if (listeners.signal.aborted) return;
    listeners.abort();
    clearTimeout(timer);
    pending.length = 0;
    socket.close();
    if (error) result.reject(error);
    else result.resolve(parts.join(" "));
    parts.length = 0;
  }

  function send(data) {
    try {
      socket.send(data);
      if (Buffer.isBuffer(data)) onSamples?.(data.length / 2);
    } catch {
      end(new Error("Speech recognition send failed"));
    }
  }

  function closeStream() {
    send(JSON.stringify({ type: "CloseStream" }));
  }

  socket.addEventListener("open", () => {
    open = true;
    if (!finishing) clearTimeout(timer);
    for (const chunk of pending) send(chunk);
    pending.length = 0;
    if (finishing) closeStream();
  }, events);
  socket.addEventListener("message", ({ data }) => {
    try {
      const packet = JSON.parse(data);
      if (packet.type === "Results" && packet.is_final === true) {
        const text = packet.channel?.alternatives?.[0]?.transcript;
        if (typeof text !== "string") throw new Error();
        if (text.trim()) parts.push(text.trim());
      } else if (packet.type === "Metadata" && finishing) {
        end();
      } else if (packet.type === "Error") {
        throw new Error();
      }
    } catch {
      end(new Error("Invalid speech recognition response"));
    }
  }, events);
  socket.addEventListener("error", () => end(new Error("Speech recognition socket failed")), events);
  socket.addEventListener("close", () => end(new Error("Speech recognition closed before final results")), events);
  signal.addEventListener("abort", () => end(signal.reason), events);

  return {
    push(samples) {
      if (!samples.length || finishing || listeners.signal.aborted) return;
      bytes += samples.byteLength;
      if (bytes > 31 * 32_000) {
        end(new Error("Speech recognition turn exceeds demo limit"));
        return;
      }
      const pcm = Buffer.from(new Uint8Array(samples.buffer, samples.byteOffset, samples.byteLength));
      if (open) send(pcm);
      else pending.push(pcm);
    },
    finish() {
      if (!finishing && !listeners.signal.aborted) {
        finishing = true;
        clearTimeout(timer);
        timer = setTimeout(() => end(new Error("Speech recognition final result timed out")), 12_000);
        if (open) closeStream();
      }
      return result.promise;
    },
  };
}
