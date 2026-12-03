export function hostedControls(config, client) {
  const button = document.getElementById("hands-free");
  const talk = document.getElementById("talk");
  const hint = document.getElementById("voice-hint");
  const replay = document.getElementById("replay-link");
  if (config.replayUrl) replay.href = config.replayUrl;
  if (config.hosted) {
    replay.hidden = !config.replayUrl;
    button.onclick = () => {
      const voice = client();
      void voice?.setHandsFree(!voice.getSnapshot().handsFree);
    };
  }
  return {
    header: config.hosted ? { "x-demo-invite": location.hash.slice(1) } : {},
    update({ phase, handsFree, switchingMode }) {
      if (!config.hosted) return;
      button.hidden = ["disconnected", "connecting"].includes(phase);
      button.disabled = !!switchingMode || !["ready", "listening"].includes(phase);
      button.setAttribute("aria-pressed", String(!!handsFree));
      talk.hidden ||= !!handsFree;
      hint.textContent = handsFree ? "Speak when you’re ready" : "Hold Space after connecting";
    },
    quotaMessage() {
      return config.hosted ? "Free voice quota is limited right now." :
        "Free voice quota used up. Try the scripted demo.";
    },
  };
}
