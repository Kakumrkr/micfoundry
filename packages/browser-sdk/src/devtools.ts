import type { JsonValue } from "./protocol.js";
import type { ReplayExchange } from "./replay.js";

type Stage = { stage: string; atMs: number; durationMs?: number };
type HostExchange = {
  command: { operation: string; action?: string; input?: JsonValue };
  response: JsonValue;
};

export interface DevtoolsTurn {
  id: string;
  text: string;
  captions: readonly string[];
  modelCalls?: readonly { name: string; arguments: string }[];
  host: readonly HostExchange[];
  stages: readonly Stage[];
  status: string;
}

export interface DevtoolsView {
  turns: readonly DevtoolsTurn[];
  limited?: boolean;
  scenario?: { version: 1; exchanges: readonly ReplayExchange[] };
}

const stageNames: Readonly<Record<string, string>> = {
  endpoint: "Endpoint",
  "stt-final": "Speech recognition",
  "llm-first-token": "Model first token",
  "llm-complete": "Model response",
  "screen-round-trip": "Screen context",
  tool: "Host action",
  "tts-first-audio": "Speech synthesis",
  "reply-first-audio": "Reply audio",
  "playout-end": "Playback complete",
};

function element<K extends keyof HTMLElementTagNameMap>(
  document: Document, tag: K, text?: string,
): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  if (text !== undefined) node.textContent = text;
  return node;
}

function waterfall(document: Document, stages: readonly Stage[]) {
  const list = element(document, "ul");
  list.className = "voice-devtools-waterfall";
  const starts = stages.map(({ atMs, durationMs }) => atMs - (durationMs ?? 0));
  const start = Math.min(0, ...starts);
  const span = Math.max(1, ...stages.map(({ atMs }) => atMs)) - start;
  for (const [index, { stage, atMs, durationMs }] of stages.entries()) {
    const row = element(document, "li");
    const title = Object.hasOwn(stageNames, stage) ? stageNames[stage] : stage.replaceAll("-", " ");
    const range = durationMs === undefined ? Math.round(atMs).toString() :
      `${Math.round(starts[index] ?? atMs)} to ${Math.round(atMs)}`;
    const track = element(document, "div");
    track.className = "voice-devtools-track";
    track.setAttribute("aria-hidden", "true");
    const mark = element(document, "i");
    mark.style.left = `${((starts[index] ?? atMs) - start) / span * 100}%`;
    mark.style.width = `${(durationMs ?? 0) / span * 100}%`;
    track.append(mark);
    row.append(element(document, "span", title), element(document, "span", `${range} ms`), track);
    list.append(row);
  }
  return list;
}

function renderTurn(document: Document, turn: DevtoolsTurn) {
  const details = element(document, "details");
  details.dataset.turn = turn.id;
  details.append(element(document, "summary", turn.text || "Listening…"));
  const content = element(document, "div");
  content.className = "voice-devtools-content";
  if (turn.captions.length) content.append(element(document, "p", turn.captions.join(" ")));
  for (const call of turn.modelCalls ?? []) {
    content.append(element(document, "h4", `Tool · ${call.name}`));
    content.append(element(document, "pre", call.arguments));
  }
  for (const { command, response } of turn.host) {
    const action = command.action ? `${command.action} · ${command.operation}` : command.operation;
    const status = response && typeof response === "object" && "status" in response &&
      typeof response.status === "string" ? response.status : undefined;
    content.append(element(document, "h4", `Host · ${action}${status ? ` · ${status}` : ""}`));
    content.append(element(document, "pre", JSON.stringify({
      ...(command.input !== undefined && { arguments: command.input }), host: response,
    }, null, 2)));
  }
  if (turn.stages.length) {
    content.append(element(document, "h4", "Stage waterfall"));
    content.append(waterfall(document, turn.stages));
  }
  if (turn.status !== "done") content.append(element(document, "p", turn.status));
  details.append(content);
  return details;
}

/** Mount a host-supplied, in-memory view only when the host opts in. */
export function mountVoiceDevtools(root: HTMLElement, { enabled = false } = {}) {
  if (!enabled) return undefined;
  const document = root.ownerDocument;
  const save = element(document, "button", "Save as test");
  const info = element(document, "p");
  info.className = "voice-devtools-description";
  const list = element(document, "div");
  const header = element(document, "div");
  let scenario: DevtoolsView["scenario"];
  let signature: string | undefined;
  save.type = "button";
  save.disabled = true;
  header.className = "voice-devtools-header";
  header.append(element(document, "h3", "Recorded turns"), save);
  save.onclick = () => {
    if (!scenario) return;
    const url = URL.createObjectURL(new Blob([JSON.stringify(scenario, null, 2)], { type: "application/json" }));
    const link = element(document, "a");
    link.href = url;
    link.download = "voice-scenario.json";
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 1_000);
  };
  root.replaceChildren(header, info, list);
  root.hidden = false;
  return {
    update(view: DevtoolsView) {
      scenario = view.scenario;
      save.disabled = !scenario;
      if (view.limited) info.textContent = "Recording limit reached. Reset to capture a new session.";
      else if (view.turns.some(({ status }) => status === "failed" || status === "interrupted"))
        info.textContent = "A turn did not finish. Reset to capture a replayable session.";
      else info.textContent = view.turns.length ?
        "Exports include the conversation and host data." : "Turns appear here after you speak or type.";
      const next = JSON.stringify(view.turns);
      if (signature === next) return;
      signature = next;
      const open = new Set(Array.from(list.querySelectorAll("details[open]"), (node) =>
        (node as HTMLDetailsElement).dataset.turn));
      const focused = (document.activeElement as HTMLElement | null)?.closest("details")?.dataset.turn;
      const rows = view.turns.toReversed().map((turn) => {
        const row = renderTurn(document, turn);
        row.open = open.has(turn.id);
        return row;
      });
      list.replaceChildren(...rows);
      if (focused) rows.find((row) => row.dataset.turn === focused)?.querySelector("summary")?.focus();
    },
  };
}
