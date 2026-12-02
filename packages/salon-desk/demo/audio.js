export function createAudio(onLevel) {
  let context;
  let frame;
  let player;
  const meters = new Map();
  async function resume() {
    context ??= new AudioContext();
    if (context.state !== "running") await context.resume();
  }
  function loop() {
    frame = requestAnimationFrame(loop);
    const levels = { microphone: 0, reply: 0 };
    for (const [role, { analyzer, values }] of meters) {
      analyzer.getFloatTimeDomainData(values);
      const rms = Math.sqrt(values.reduce((sum, sample) => sum + sample * sample, 0) / values.length);
      levels[role] = Math.min(1, rms * 9);
    }
    onLevel(levels);
  }
  function meter(source, role, audible = false) {
    meters.get(role)?.source.disconnect();
    const analyzer = context.createAnalyser();
    analyzer.fftSize = 256;
    source.connect(analyzer);
    if (audible) analyzer.connect(context.destination);
    meters.set(role, { source, analyzer, values: new Float32Array(analyzer.fftSize) });
    frame ??= requestAnimationFrame(loop);
    return analyzer;
  }
  return {
    resume,
    track(track, role) {
      if (context) meter(context.createMediaStreamSource(new MediaStream([track])), role);
    },
    play(source, signal) {
      if (!context) return;
      player?.pause();
      const audio = new Audio(source);
      player = audio;
      const node = context.createMediaElementSource(audio);
      const analyzer = meter(node, "reply", true);
      function finish() {
        audio.pause();
        node.disconnect();
        analyzer.disconnect();
        signal.removeEventListener("abort", finish);
        if (player === audio) player = undefined;
      }
      signal.addEventListener("abort", finish, { once: true });
      audio.addEventListener("ended", finish, { once: true });
      void audio.play().catch(finish);
    },
    reset() {
      player?.pause();
      player = undefined;
      if (frame !== undefined) cancelAnimationFrame(frame);
      frame = undefined;
      for (const { source, analyzer } of meters.values()) {
        source.disconnect();
        analyzer.disconnect();
      }
      meters.clear();
      onLevel({ microphone: 0, reply: 0 });
    },
  };
}
