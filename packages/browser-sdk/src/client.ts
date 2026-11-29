import {
  type BrowserPacket,
  type Confirmation,
  type Decision,
  encodePacket,
  type JsonObject,
  type JsonValue,
  readWorkerPacket,
  type Receipt,
  type UiResult,
} from "./protocol.js";

export type VoicePhase =
  | "disconnected"
  | "connecting"
  | "ready"
  | "starting"
  | "listening"
  | "thinking";

export interface VoiceSnapshot {
  readonly phase: VoicePhase;
  readonly status: string;
  readonly userCaption?: string;
  readonly assistantCaption?: string;
  readonly confirmation?: Confirmation;
  readonly deciding?: boolean;
  readonly decisionError?: string;
}

export interface VoiceTransport {
  open(options: {
    signal: AbortSignal;
    receive(data: Uint8Array): void;
    disconnected(): void;
  }): Promise<{
    send(data: Uint8Array<ArrayBuffer>): Promise<void>;
    microphone(enabled: boolean): void;
  }>;
}

export type UiHandler = (
  input: JsonObject,
  signal: AbortSignal,
) => JsonValue | Promise<JsonValue>;

type Connection = {
  controller: AbortController;
  link?: Awaited<ReturnType<VoiceTransport["open"]>>;
  pending: Map<string, (status: Receipt) => void>;
};

type Turn = {
  id: string;
  released: boolean;
  controller: AbortController;
  uiCalls: Set<string>;
  timer?: ReturnType<typeof setTimeout>;
};

export const initialVoiceSnapshot: VoiceSnapshot = Object.freeze({
  phase: "disconnected",
  status: "Connect microphone",
});

export function createVoiceClient(options: {
  transport: VoiceTransport;
  getScreenContext?: () => JsonObject;
  uiActions?: ReadonlyMap<string, UiHandler>;
  decide?: (
    card: Confirmation,
    decision: Decision,
    signal: AbortSignal,
  ) => Promise<void>;
}) {
  const listeners = new Set<() => void>();
  const actions = new Map(options.uiActions);
  let snapshot = initialVoiceSnapshot;
  let connection: Connection | undefined;
  let turn: Turn | undefined;

  function update(state: VoiceSnapshot) {
    snapshot = Object.freeze(state);
    for (const notify of listeners) notify();
  }

  function clearTurn() {
    const active = turn;
    turn = undefined;
    if (!active) return;
    clearTimeout(active.timer);
    active.controller.abort();
  }

  function close(status: string) {
    const session = connection;
    connection = undefined;
    clearTurn();
    session?.controller.abort();
    update({ phase: "disconnected", status });
  }

  async function request(
    session: Connection,
    packet: Exclude<BrowserPacket, { type: "ui-result" }>,
    timeoutMs: number,
  ) {
    const { signal } = session.controller;
    signal.throwIfAborted();
    const link = session.link;
    if (!link) throw new Error("Voice transport is closed");
    const bytes = encodePacket(packet);
    let timer: ReturnType<typeof setTimeout> | undefined;
    let onAbort: (() => void) | undefined;
    try {
      return await new Promise<Receipt>((resolve, reject) => {
        onAbort = () => reject(signal.reason);
        signal.addEventListener("abort", onAbort, { once: true });
        timer = setTimeout(
          () => reject(new Error("Voice worker timed out")),
          timeoutMs,
        );
        session.pending.set(packet.id, resolve);
        link.send(bytes).catch(reject);
      });
    } finally {
      clearTimeout(timer);
      session.pending.delete(packet.id);
      if (onAbort) signal.removeEventListener("abort", onAbort);
    }
  }

  function receive(session: Connection, bytes: Uint8Array) {
    if (connection !== session) return;
    const packet = readWorkerPacket(bytes);
    if (!packet) return;
    if (packet.type === "receipt") {
      session.pending.get(packet.id)?.(packet.status);
      return;
    }
    const active = turn;
    if (!active || packet.turn !== active.id || snapshot.phase !== "thinking")
      return;
    if (packet.type === "caption") {
      update(
        packet.role === "user"
          ? { ...snapshot, userCaption: packet.text }
          : { ...snapshot, assistantCaption: packet.text },
      );
    } else if (packet.type === "confirmation") {
      if (
        options.decide &&
        (snapshot.confirmation?.proposal !== packet.confirmation.proposal ||
          snapshot.confirmation.request !== packet.confirmation.request)
      )
        update({
          ...snapshot,
          confirmation: packet.confirmation,
          deciding: false,
          decisionError: "",
        });
    } else if (active.uiCalls.size < 8 && !active.uiCalls.has(packet.id)) {
      active.uiCalls.add(packet.id);
      void runUiAction(session, active, packet);
    }
  }

  async function runUiAction(
    session: Connection,
    active: Turn,
    packet: { id: string; name: string; input: JsonObject },
  ) {
    const signal = AbortSignal.any([
      active.controller.signal,
      AbortSignal.timeout(4_000),
    ]);
    const envelope = {
      type: "ui-result",
      turn: active.id,
      id: packet.id,
    } as const;
    let bytes: Uint8Array<ArrayBuffer>;
    try {
      const handler = actions.get(packet.name);
      if (!handler) throw new Error("UI action unavailable");
      signal.throwIfAborted();
      const value = await handler(packet.input, signal);
      signal.throwIfAborted();
      const result: UiResult = { ok: true, value };
      bytes = encodePacket({ ...envelope, result });
    } catch {
      bytes = encodePacket({ ...envelope, result: { ok: false } });
    }
    if (turn === active) await session.link?.send(bytes).catch(() => {});
  }

  async function connect() {
    if (connection) return;
    const session: Connection = {
      controller: new AbortController(),
      pending: new Map(),
    };
    connection = session;
    update({ phase: "connecting", status: "Connecting…" });
    try {
      session.link = await options.transport.open({
        signal: session.controller.signal,
        receive: (bytes) => receive(session, bytes),
        disconnected: () => {
          if (connection === session)
            close("Disconnected. Connect to try again.");
        },
      });
      for (let attempt = 0; ; attempt++) {
        const status = await request(
          session,
          { type: "ready", id: crypto.randomUUID() },
          5_000,
        );
        if (status === "ready") break;
        if (status !== "waiting" || attempt === 50)
          throw new Error("Microphone subscription timed out.");
        await new Promise((resolve) => setTimeout(resolve, 100));
      }
      if (connection === session) update({ phase: "ready", status: "Ready" });
    } catch (error) {
      if (connection === session)
        close(error instanceof Error ? error.message : "Could not connect.");
    }
  }

  async function finish() {
    const session = connection;
    const active = turn;
    if (!session || !active) return;
    active.released = true;
    if (snapshot.phase !== "listening") return;
    clearTimeout(active.timer);
    session.link?.microphone(false);
    update({ ...snapshot, phase: "thinking", status: "Waiting for reply…" });
    try {
      const receipt = await request(
        session,
        {
          type: "finish",
          id: crypto.randomUUID(),
          turn: active.id,
        },
        90_000,
      );
      if (turn !== active) return;
      if (receipt !== "done" && receipt !== "silence" && receipt !== "failed")
        throw new Error("Unexpected turn receipt");
      clearTurn();
      const status = {
        done: "Ready",
        silence: "No speech detected",
        failed: "Turn failed. Hold to try again.",
      }[receipt];
      update({ ...snapshot, phase: "ready", status });
    } catch {
      if (turn === active)
        close("Turn ended unexpectedly. Connect to try again.");
    }
  }

  async function start() {
    const session = connection;
    if (!session?.link || snapshot.phase !== "ready" || snapshot.deciding)
      return;
    const active: Turn = {
      id: crypto.randomUUID(),
      released: false,
      controller: new AbortController(),
      uiCalls: new Set(),
    };
    turn = active;
    update({ phase: "starting", status: "Starting microphone…" });
    try {
      if (
        (await request(
          session,
          {
            type: "start",
            id: active.id,
            screen: options.getScreenContext?.() ?? {},
          },
          5_000,
        )) !== "recording"
      )
        throw new Error("Worker busy");
      if (turn !== active) return;
      if (!active.released) session.link.microphone(true);
      update({ phase: "listening", status: "Listening…" });
      if (active.released) await finish();
      else active.timer = setTimeout(() => void finish(), 30_000);
    } catch {
      if (turn === active)
        close("Could not start recording. Connect to try again.");
    }
  }

  async function decide(card: Confirmation, decision: Decision) {
    const session = connection;
    if (
      !session ||
      !options.decide ||
      card !== snapshot.confirmation ||
      snapshot.deciding ||
      (decision !== "yes" && decision !== "no")
    )
      return;
    update({ ...snapshot, deciding: true, decisionError: "" });
    try {
      await options.decide(card, decision, session.controller.signal);
      if (snapshot.confirmation !== card || connection !== session) return;
      const {
        confirmation: _card,
        deciding: _busy,
        decisionError: _error,
        ...state
      } = snapshot;
      update(state);
    } catch {
      if (snapshot.confirmation === card && connection === session)
        update({
          ...snapshot,
          deciding: false,
          decisionError: "Decision could not be verified. Try this card again.",
        });
    }
  }

  return {
    connect,
    disconnect: () => close("Disconnected. Connect to try again."),
    start,
    finish,
    decide,
    getSnapshot: () => snapshot,
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
  };
}

export type VoiceClient = ReturnType<typeof createVoiceClient>;
