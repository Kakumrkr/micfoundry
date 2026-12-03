import { createVoiceClient } from "../sdk/client.js";
import { createReplayTransport } from "../sdk/replay.js";
import { mountVoiceDevtools } from "../sdk/devtools.js";
import { createAssistant, renderTimeline } from "./assistant.js";
import { createAudio } from "./audio.js";
import { createCalendar } from "./calendar.js";
import { hostedControls } from "./hosted-ui.js";
import { roleNames } from "./prompts.js";
import { mountReplay } from "./replay-page.js";

const $ = (id) => document.getElementById(id);
const config = await fetch("salon/config.json").then((response) => response.json());
const liveKit = config.mode === "live" && await import("../sdk/livekit.js");
document.body.dataset.mode = config.mode;
const devtools = mountVoiceDevtools($("devtools"), { enabled: config.devtools });
$("latency-title").hidden = $("latency").hidden = !!devtools;
let client;
let session;
let diary;
let undo;
let pending;
let serial = 0;
let held = false;
let closing = false;
let retrying = false;
const waiting = new Set();
const calendar = createCalendar();
const assistant = createAssistant({ say, client: () => client, getDiary: () => diary });
const audio = createAudio(assistant.phase);
const hosted = hostedControls(config, () => client);
const replay = mountReplay(config.replays, {
  reset: () => replaceSession(), current: () => ({ client, session }), ready: audio.resume,
  render: (events) => renderTimeline(events, []), failed: tellError,
});
const setting = (name, value) => {
  try {
    if (value === undefined) return localStorage.getItem(name);
    localStorage.setItem(name, value);
  } catch {}
};

function notice(message, kind) {
  $("notice").textContent = message ?? "";
  $("notice").hidden = !message;
  $("notice").dataset.kind = kind ?? "";
}

async function request(path, body, { signal, key, keepalive } = {}) {
  const headers = path === "join" ? { ...hosted.header } : {};
  if (key) headers.authorization = `Bearer ${key}`;
  const response = await fetch(`/salon/${path}`, {
    method: body === undefined ? "GET" : "POST",
    headers,
    body: body === undefined ? undefined : JSON.stringify(body),
    signal, keepalive,
  });
  if (response.status === 204) return;
  const result = await response.json().catch(() => ({}));
  if (!response.ok) {
    const error = new Error(result.message ?? "Voice provider unavailable. Try again.");
    error.status = response.status;
    throw error;
  }
  return result;
}

function tellError(error) {
  if (error?.status === 429) notice(hosted.quotaMessage(), "quota");
  else if (["NotAllowedError", "PermissionDeniedError"].includes(error?.name))
    notice("Microphone denied. Allow microphone access in your browser, then reconnect.", "denied");
  else notice(error?.message ?? "Voice provider unavailable. Try again.", "provider");
}

function applyDiary(value, animation) {
  diary = value;
  $("salon-name").textContent = diary.tenant.name;
  $("member-name").textContent = diary.member.name;
  $("member-role").textContent = roleNames[diary.member.role];
  $("avatar").textContent = diary.member.name.split(" ").map((part) => part[0]).join("");
  const populate = (node, values, selected) => {
    node.replaceChildren(...values.map(([id, name]) => new Option(name, id)));
    node.value = selected;
  };
  populate($("salon"), diary.salons.map(({ id, name }) => [id, name]), diary.tenant.id);
  populate($("role"), diary.roles.map((role) => [role, roleNames[role]]), diary.member.role);
  calendar.setDiary(diary, animation);
}

function reference(card) {
  return { request: card.request, proposal: card.proposal };
}

async function commit(active, card, decision, signal, source) {
  const { result, diary: updated } = active.recorded?.decision ?? await request("decision", {
    operation: card.operation ?? "decide", ...reference(card), decision, source,
  }, { key: active.key, signal });
  if (active !== session || signal?.aborted) return;
  const moved = decision === "yes" && result.status === "done" ? result.preview?.before?.id : undefined;
  calendar.setPreview(undefined);
  applyDiary(updated, moved);
  if (result.undo === "done") { undo = undefined; assistant.complete("✓ Change undone"); }
  else if (card.operation === "undo") {
    if (result.undo !== "available") undo = undefined;
    assistant.complete(decision === "no" ? "Undo declined" : "Undo window closed");
  }
  else if (result.status === "done") {
    assistant.complete("✓ Diary updated");
    if (result.undo === "available") undo = { ...reference(card), until: result.undoUntil };
  } else {
    assistant.complete(result.status === "cancelled" ? "Change declined" : "Change unavailable");
  }
  updateClock();
  void telemetry(true);
}

function makeClient(active) {
  const transport = active.recorded ? createReplayTransport(active.recorded.recording, { playAudio: audio.play }) :
    config.mode === "scripted" ? createReplayTransport(async (packet, signal) => {
    if (packet.type === "typed") {
      try {
        return await request("turn", packet, { signal, key: active.key });
      } catch (error) {
        if (signal.aborted) throw error;
        tellError(error);
        return [{ atMs: 0, packet: { type: "receipt", id: packet.id, status: "failed" } }];
      }
    }
    const status = { start: "recording", finish: "silence" }[packet.type] ?? "ready";
    return [{ atMs: 0, packet: { type: "receipt", id: packet.id, status } }];
  }, { playAudio: audio.play }) : liveKit.createLiveKitTransport({
    audio: $("audio"), workerIdentity: "worker", onAudioTrack: audio.track,
    async getCredentials(signal) {
      try {
        const result = await request("join", {}, { signal, key: active.key });
        active.expiresAt = result.expiresAt;
        return result;
      }
      catch (error) { if (!signal.aborted) tellError(error); throw error; }
    },
  });
  const voice = createVoiceClient({
    transport, spokenDecisions: true,
    getScreenContext: () => ({ day: calendar.day }),
    isConfirmationVisible: (card) => voice.getSnapshot().confirmation === card &&
      !$("confirmation").hidden && !$("intro").open && !$("reset-dialog").open && document.visibilityState === "visible",
    decide: (card, decision, signal, source) => commit(active, card, decision, signal, source),
  });
  let lastPhase = "disconnected";
  voice.subscribe(() => {
    if (active !== session) return;
    const snapshot = voice.getSnapshot();
    const { phase, confirmation } = snapshot;
    if (confirmation && phase === "ready") waiting.add(confirmation.proposal);
    const changed = phase !== lastPhase;
    const previous = lastPhase;
    lastPhase = phase;
    const preview = confirmation?.operation ? undefined : confirmation?.preview;
    if (preview !== pending) {
      pending = preview;
      if (preview?.after?.startsAt && confirmation.action === "moveAppointment") {
        const target = new Intl.DateTimeFormat("sv-SE", {
          timeZone: diary.tenant.timeZone, dateStyle: "short",
        }).format(new Date(preview.after.startsAt));
        document.querySelector(`[data-day="${CSS.escape(target)}"]`)?.click();
      }
      calendar.setPreview(preview);
    }
    assistant.update(snapshot);
    hosted.update(snapshot);
    if (changed && phase === "ready") {
      if (snapshot.status.startsWith("Turn failed") && $("notice").hidden) tellError();
      void telemetry(true);
    }
    if (changed && phase === "disconnected" && !closing) {
      active.needsRefresh = config.mode === "live";
      if (previous !== "connecting") {
        notice("Connection interrupted. Reconnect to start a fresh session.", "reconnecting");
      } else if ($("notice").hidden) {
        const denied = /denied|permission|not allowed/i.test(snapshot.status);
        tellError(Object.assign(new Error(snapshot.status), { name: denied ? "NotAllowedError" : "Error" }));
      }
    }
  });
  return voice;
}

async function replaceSession(tenantId, role, resetDay = true) {
  const turn = ++serial;
  const old = session;
  session = undefined;
  client?.disconnect();
  client = undefined;
  audio.reset();
  pending = undefined;
  waiting.clear();
  undo = undefined;
  updateClock();
  assistant.reset();
  calendar.setPreview(undefined);
  if (resetDay) calendar.resetDay();
  renderTimeline([], []);
  devtools?.update({ turns: [] });
  if (old?.key) void request("close", {}, { key: old.key, keepalive: true }).catch(() => {});
  $("salon").disabled = $("role").disabled = $("connect").disabled = true;
  try {
    const recorded = replay?.();
    const active = recorded ? { diary: recorded.diary, recorded } : await request("session", { tenantId, role });
    if (turn !== serial) {
      if (active.key) void request("close", {}, { key: active.key }).catch(() => {});
      return;
    }
    applyDiary(active.diary);
    session = active;
    client = makeClient(active);
    assistant.update(client.getSnapshot());
  } catch (error) {
    if (turn === serial) tellError(error);
  } finally {
    if (turn === serial) $("salon").disabled = $("role").disabled = $("connect").disabled = false;
  }
}

async function connect() {
  if (retrying) return;
  notice();
  try {
    retrying = true;
    await audio.resume();
    if (!session || session.needsRefresh)
      await replaceSession(diary?.tenant.id ?? "maple", diary?.member.role ?? "front-desk", false);
    await client?.connect();
  } catch (error) { tellError(error); }
  finally { retrying = false; }
}

async function say(text) {
  if (!text.trim()) return;
  if (client?.getSnapshot().phase === "disconnected") await connect();
  if (client?.getSnapshot().phase === "ready") {
    notice();
    await client.submitText(text);
  }
}

async function telemetry(force = false) {
  const active = session;
  if (!active?.key || (!force && $("timeline-panel").hidden)) return;
  try {
    const { events, traces, quota } = await request("telemetry", undefined, { key: active.key });
    if (active !== session) return;
    if (quota) notice(hosted.quotaMessage(), "quota");
    const timeline = events.flatMap((event) => event.label === "Proposal created" && waiting.has(event.detail) ?
      [event, { label: "Waiting for your yes" }] : [event]);
    const signature = JSON.stringify([timeline, traces]);
    if (active.telemetry !== signature) {
      active.telemetry = signature;
      renderTimeline(timeline, devtools ? [] : traces);
    }
    if (devtools && !$("timeline-panel").hidden && !active.inspecting) {
      active.inspecting = true;
      try {
        const view = await request("devtools", undefined, { key: active.key });
        if (active === session) devtools.update(view);
      } finally {
        active.inspecting = false;
      }
    }
  } catch {}
}

function updateClock() {
  const seconds = undo && Math.max(0, (undo.until - Date.now()) / 1000);
  $("undo-toast").hidden = !seconds;
  if (seconds) $("countdown-ring").style.strokeDashoffset = 100 - Math.min(100, seconds / 30 * 100);
  const remaining = session?.expiresAt && Math.ceil(Math.max(0, session.expiresAt - Date.now()) / 1000);
  $("session-time").hidden = remaining === undefined;
  if (remaining !== undefined)
    $("session-time").textContent = `Session time left ${Math.floor(remaining / 60)}:${String(remaining % 60).padStart(2, "0")}`;
}
setInterval(updateClock, 250);
setInterval(() => void telemetry(), 160);

function stopTalking() { if (held) { held = false; void client?.finish(); } }
function startTalking() { if (!held && !$("talk").disabled && !$("talk").hidden) { held = true; void client.start(); } }

$("connect").onclick = async () => { await connect(); if (!$("talk").hidden) $("talk").focus(); };
$("talk").onpointerdown = (event) => {
  if (event.button === 0) {
    event.preventDefault();
    $("talk").setPointerCapture(event.pointerId);
    startTalking();
  }
};
$("talk").onpointerup = $("talk").onpointercancel = stopTalking;
$("talk").onclick = (event) => {
  if (event.detail !== 0) return;
  if (held) stopTalking();
  else startTalking();
};
window.addEventListener("keydown", (event) => {
  if (event.code !== "Space" || event.repeat || event.altKey || event.ctrlKey || event.metaKey ||
      $("intro").open || $("reset-dialog").open ||
      (event.target !== $("talk") && event.target.closest?.("button, input, select, a, textarea, [contenteditable]")) ||
      $("talk").hidden || $("talk").disabled) return;
  event.preventDefault();
  startTalking();
});
window.addEventListener("keyup", (event) => {
  if (held && event.code === "Space") { event.preventDefault(); stopTalking(); }
});
window.addEventListener("blur", stopTalking);
window.addEventListener("offline", () => notice("Connection interrupted. Reconnecting when the network returns.", "reconnecting"));
window.addEventListener("online", () => { if (!replay) void connect(); });
window.addEventListener("pagehide", () => {
  closing = true;
  client?.disconnect();
  if (session?.key) void request("close", {}, { key: session.key, keepalive: true }).catch(() => {});
});

$("typed").onsubmit = (event) => {
  event.preventDefault();
  const field = $("utterance");
  if (field.value.trim()) void say(field.value);
  field.value = "";
};
$("undo").onclick = async () => {
  const active = session;
  if (!active || !undo || undo.until <= Date.now()) return;
  $("undo").disabled = true;
  try { await commit(active, { ...undo, operation: "undo" }, "yes", undefined, "tap"); }
  catch (error) { tellError(error); }
  finally { $("undo").disabled = false; }
};
$("salon").onchange = () => { notice(); void replaceSession($("salon").value, "front-desk"); };
$("role").onchange = () => { notice(); void replaceSession(diary.tenant.id, $("role").value); };
$("reset").onclick = () => { $("reset-dialog").returnValue = ""; $("reset-dialog").showModal(); };
$("reset-dialog").onclose = () => {
  if ($("reset-dialog").returnValue === "reset") {
    notice();
    void replaceSession(diary?.tenant.id ?? "maple", diary?.member.role ?? "front-desk");
  }
};

function theme(value) {
  document.documentElement.dataset.theme = value;
  $("theme").setAttribute("aria-pressed", String(value === "dark"));
  setting("salon-theme", value);
}
theme(setting("salon-theme") ?? "light");
$("theme").onclick = () => theme(document.documentElement.dataset.theme === "light" ? "dark" : "light");
function showTimeline(open) {
  $("timeline-panel").hidden = !open;
  $("toggle-timeline").setAttribute("aria-expanded", String(open));
  if (open) void telemetry(true);
}
$("toggle-timeline").onclick = () => showTimeline($("timeline-panel").hidden);
$("close-timeline").onclick = () => { showTimeline(false); $("toggle-timeline").focus(); };
$("intro").onclose = () => setting("salon-intro", "seen");
$("skip-intro").onclick = () => $("intro").close();
$("start-intro").onclick = () => { $("intro").close(); $("connect").click(); };
$("mode").textContent = { live: "Live microphone", scripted: "Scripted practice", replay: "Recorded practice" }[config.mode];
await replaceSession("maple", "front-desk");
if (!replay && !setting("salon-intro")) $("intro").showModal();
