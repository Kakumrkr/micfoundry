import { prompts } from "./prompts.js";

const $ = (id) => document.getElementById(id);
const reduced = matchMedia("(prefers-reduced-motion: reduce)");
const statuses = {
  idle: "Ready for you",
  listening: "Listening…",
  thinking: "Checking the diary…",
  speaking: "Speaking…",
  waiting: "Waiting for your yes",
};
const stageNames = {
  "stt-final": "Speech recognition",
  "llm-first-token": "Model first token",
  "llm-complete": "Model response",
  tool: "Host action",
  "tts-first-audio": "Speech synthesis",
  "reply-first-audio": "Reply audio",
  "playout-end": "Playback complete",
};

function write(node, text, fields = []) {
  if (!text) { node.replaceChildren(); return; }
  const escaped = fields.map((field) => field.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"));
  if (!escaped.length) { node.textContent = text; return; }
  const pattern = new RegExp(`(${escaped.join("|")})`, "g");
  node.replaceChildren(...text.split(pattern).map((part, index) => {
    if (index % 2 === 0) return part;
    const strong = document.createElement("strong");
    strong.textContent = part;
    return strong;
  }));
}

export function createAssistant({ say, client, getDiary }) {
  const orb = $("orb");
  let state = {};
  let oldCard;
  let oldFields = [];
  let captionText = "";
  let userText = "";
  let replyBubble;
  let captionTimer;
  let speakingUntil = 0;
  let completed;
  const suggestions = Object.keys(prompts).map((key) => {
    const button = document.createElement("button");
    button.type = "button";
    button.dataset.say = key;
    button.textContent = prompts[key];
    button.onclick = () => void say(prompts[key]);
    $("suggestions").append(button);
    return [key, button];
  });

  function phase(levels = {}) {
    const { phase, confirmation } = state;
    if (levels.reply > .06) speakingUntil = performance.now() + 190;
    const listening = ["starting", "listening"].includes(phase);
    const speaking = performance.now() < speakingUntil;
    const next = listening ? "listening" : speaking ? "speaking" :
      phase === "thinking" ? "thinking" : confirmation ? "waiting" : "idle";
    if (orb.dataset.state !== next) orb.dataset.state = next;
    if (!reduced.matches) orb.style.setProperty("--level", listening ? levels.microphone ?? 0 : levels.reply ?? 0);
    const status = phase === "connecting" ? "Connecting…" : statuses[next];
    if ($("status").textContent !== status) $("status").textContent = status;
  }

  function showCard(card) {
    const { preview } = card ?? {};
    const fields = [...new Set([preview?.before, preview?.after].flatMap((entry) =>
      entry ? [entry.client, entry.time, entry.staff] : []))].sort((a, b) => b.length - a.length);
    oldFields = fields;
    $("confirmation").hidden = !card && !completed;
    $("card-actions").hidden = !card;
    if (!card && !completed) return;
    $("card-title").textContent = card
      ? ({ moveAppointment: "Review appointment move", createBooking: "Review new booking", cancelAppointment: "Review cancellation" })[card.action] ?? "Review change"
      : completed;
    if (card?.operation === "undo") $("card-title").textContent = "Review undo";
    write($("read-back"), card?.readBack ?? "", fields);
    $("card-instruction").textContent = card ? "Say yes or tap Confirm" : "";
    const comparison = $("comparison");
    comparison.replaceChildren();
    if (!preview?.before || !preview.after || card.operation) return;
    for (const [index, entry] of [preview.before, preview.after].entries()) {
      const detail = document.createElement("div");
      const label = document.createElement("span");
      detail.className = "comparison-item";
      label.textContent = index ? "After" : "Before";
      detail.append(label, entry.status === "cancelled" ? "Cancelled" : entry.time);
      if (index) comparison.append("→");
      comparison.append(detail);
    }
  }

  function addBubble(kind) {
    const bubble = document.createElement("p");
    bubble.className = `bubble ${kind}`;
    $("captions").append(bubble);
    return bubble;
  }

  function captions(next, force) {
    const said = next.userCaption ?? "";
    if (said !== userText) {
      userText = said;
      clearInterval(captionTimer);
      if (replyBubble) write(replyBubble, captionText, oldFields);
      replyBubble = undefined;
      captionText = "";
      if (said) {
        addBubble("you").textContent = said;
        replyBubble = addBubble("reply");
        $("captions").scrollTop = $("captions").scrollHeight;
      }
    }
    if (!replyBubble) return;
    const answer = next.assistantCaption ?? "";
    if (answer === captionText && !force) return;
    clearInterval(captionTimer);
    captionText = answer;
    const bubble = replyBubble;
    if (!answer || reduced.matches || force) {
      write(bubble, answer, oldFields);
      return;
    }
    let end = 0;
    const words = [...answer.matchAll(/\S+\s*/g)];
    function reveal() {
      const current = words[end++];
      write(bubble, answer.slice(0, current.index + current[0].length), oldFields);
      if (end >= words.length) clearInterval(captionTimer);
    }
    reveal();
    if (end < words.length) captionTimer = setInterval(reveal, 21);
  }

  function update(next) {
    if (completed && next.phase !== state.phase && ["starting", "thinking"].includes(next.phase)) {
      completed = undefined;
      showCard(oldCard);
    }
    state = next;
    const card = next.confirmation;
    const changed = card !== oldCard;
    if (changed) {
      if (card) completed = undefined;
      oldCard = card;
      showCard(card);
    }
    captions(next, changed && next.assistantCaption === captionText);
    phase();
    const running = !["disconnected", "connecting"].includes(next.phase);
    $("connect").hidden = running;
    $("connect").disabled = next.phase === "connecting";
    $("talk").hidden = !running;
    $("talk").disabled = next.phase === "thinking" || !!next.deciding;
    $("talk").setAttribute("aria-pressed", String(next.phase === "listening"));
    $("confirm").disabled = $("decline").disabled = !!next.deciding;
    $("card-instruction").textContent = next.decisionError || (card ? "Say yes or tap Confirm" : "");
    const diary = getDiary();
    const maple = diary?.tenant.id === "maple";
    const frontDesk = diary?.member.role === "front-desk";
    for (const [key, button] of suggestions) {
      button.hidden = !({
        move: maple && frontDesk,
        sharma: maple && frontDesk && next.assistantCaption?.includes("Priya Patel"),
        jordan: maple,
        cancel: maple && !frontDesk,
        maple: !maple,
        note: maple,
        undo: false,
      })[key];
      button.disabled = !diary || !["ready", "disconnected"].includes(next.phase) || !!next.deciding;
    }
  }

  $("confirm").onclick = () => void client()?.decide(oldCard, "yes");
  $("decline").onclick = () => void client()?.decide(oldCard, "no");
  return {
    update, phase,
    complete(label) { completed = label; if (!oldCard) showCard(); },
    reset() {
      completed = undefined;
      oldCard = undefined;
      oldFields = [];
      speakingUntil = 0
      clearInterval(captionTimer);
      $("captions").replaceChildren();
      userText = "";
      captionText = "";
      replyBubble = undefined;
      showCard();
      update({ phase: "disconnected" });
    },
  };
}

export function renderTimeline(events, traces) {
  $("timeline").replaceChildren(...events.map(({ label, detail }) => {
    const row = document.createElement("li");
    row.textContent = label;
    if (detail) {
      const info = document.createElement("span");
      info.textContent = detail;
      row.append(info);
    }
    return row;
  }));
  if (!events.length) $("timeline").append(Object.assign(document.createElement("li"), { textContent: "Turn events will appear here." }));
  $("latency").replaceChildren(...traces.toReversed().map(({ mode, stages }) => {
    const group = document.createElement("div");
    group.className = "latency-turn";
    group.textContent = mode === "typed" ? "Typed turn" : "Voice turn";
    const shown = stages.filter(({ stage }) => stageNames[stage]);
    const max = Math.max(1, ...shown.map(({ atMs, durationMs }) => durationMs ?? atMs));
    for (const { stage, atMs, durationMs } of shown) {
      const row = document.createElement("div");
      const graphic = document.createElement("i");
      const ms = Math.max(0, Math.round(durationMs ?? atMs));
      row.className = "stage";
      graphic.style.width = `${Math.max(1, ms / max * 100)}%`;
      row.append(Object.assign(document.createElement("span"), { textContent: stageNames[stage] }),
        Object.assign(document.createElement("span"), { textContent: `${ms} ms` }), graphic);
      group.append(row);
    }
    return group;
  }));
}
