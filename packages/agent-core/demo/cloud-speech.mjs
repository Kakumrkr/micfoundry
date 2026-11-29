function wave(samples) {
  const header = Buffer.alloc(44);
  header.write("RIFF", 0);
  header.writeUInt32LE(36 + samples.byteLength, 4);
  header.write("WAVEfmt ", 8);
  header.writeUInt32LE(16, 16);
  header.writeUInt16LE(1, 20);
  header.writeUInt16LE(1, 22);
  header.writeUInt32LE(16_000, 24);
  header.writeUInt32LE(32_000, 28);
  header.writeUInt16LE(2, 32);
  header.writeUInt16LE(16, 34);
  header.write("data", 36);
  header.writeUInt32LE(samples.byteLength, 40);
  return Buffer.concat([
    header,
    Buffer.from(samples.buffer, samples.byteOffset, samples.byteLength),
  ]);
}

export function deepgramSpeech({ apiKey, transport = fetch }) {
  const policy = Object.freeze({ trainsOnData: false, retainsData: false });

  async function post(path, params, type, body, signal) {
    const url = new URL(path, "https://api.deepgram.com");
    url.search = new URLSearchParams({ ...params, mip_opt_out: "true" });
    const response = await transport(
      new Request(url, {
        method: "POST",
        redirect: "error",
        headers: { authorization: `Token ${apiKey}`, "content-type": type },
        body,
        signal: AbortSignal.any([signal, AbortSignal.timeout(12_000)]),
      }),
    );
    if (!response.ok) {
      await response.body?.cancel();
      throw new Error(`Deepgram returned HTTP ${response.status}`);
    }
    return response;
  }

  return {
    policy,
    async transcribe(samples, signal) {
      const response = await post(
        "/v1/listen",
        {
          model: "nova-3",
          language: "en",
        },
        "audio/wav",
        wave(samples),
        signal,
      );
      const data = await response.json();
      const transcript =
        data?.results?.channels?.[0]?.alternatives?.[0]?.transcript;
      if (typeof transcript !== "string")
        throw new Error("Invalid transcription");
      return transcript;
    },
    async synthesize(text, signal, firstAudio) {
      if (text.length > 2_000)
        throw new Error("Voice reply exceeds demo limit");
      const response = await post(
        "/v1/speak",
        {
          model: "aura-2-asteria-en",
          encoding: "linear16",
          sample_rate: "24000",
          container: "none",
        },
        "application/json",
        JSON.stringify({ text }),
        signal,
      );
      if (!response.headers.get("content-type")?.startsWith("audio/")) {
        await response.body?.cancel();
        throw new Error("Invalid speech content type");
      }
      const reader = response.body.getReader();
      const chunks = [];
      let bytes = 0;
      try {
        for (
          let chunk = await reader.read();
          !chunk.done;
          chunk = await reader.read()
        ) {
          bytes += chunk.value.byteLength;
          if (bytes > 24_000 * 2 * 60)
            throw new Error("Voice reply exceeds demo limit");
          if (bytes >= 2 && bytes - chunk.value.byteLength < 2) firstAudio?.();
          chunks.push(chunk.value);
        }
      } finally {
        await reader.cancel();
      }
      if (bytes === 0 || bytes % 2) throw new Error("Invalid speech output");
      const data = Buffer.concat(chunks, bytes);
      return new Int16Array(data.buffer, data.byteOffset, bytes / 2).slice();
    },
  };
}
