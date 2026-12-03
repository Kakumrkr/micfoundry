import type {
  Turn,
  VoiceClientOptions,
  VoiceSnapshot,
} from "./client-types.js";
import {
  type Connection,
  newTurn,
  request,
  sendScreen,
  sendUiResult,
} from "./connection.js";
import {
  type BrowserPacket,
  type Confirmation,
  type Decision,
  type DecisionSource,
  matchesCard,
  maxTypedUtteranceChars,
  readWorkerPacket,
  type TurnStatus,
} from "./protocol.js";

export type {
  UiHandler,
  VoicePhase,
  VoiceSnapshot,
  VoiceTransport,
} from "./client-types.js";

export const initialVoiceSnapshot: VoiceSnapshot = Object.freeze({
  phase: "disconnected",
  status: "Connect microphone",
});

/** Create a browser session for microphone, typed turns, captions and confirmation. */
export function createVoiceClient(options: VoiceClientOptions) {
  const listeners = new Set<() => void>();
  const actions = new Map(options.uiActions);
  let snapshot = initialVoiceSnapshot;
  let connection: Connection | undefined;
  let turn: Turn | undefined;
  let handsFreeMode: string | undefined;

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
    handsFreeMode = undefined;
    clearTurn();
    session?.controller.abort();
    update({ phase: "disconnected", status });
  }

  function receive(session: Connection, bytes: Uint8Array) {
    if (connection !== session) return;
    const packet = readWorkerPacket(bytes);
    if (!packet) return;
    if (packet.type === "receipt") {
      session.pending.get(packet.id)?.(packet.status);
      return;
    }
    if (packet.type === "hands-free-idle") {
      if (packet.id !== handsFreeMode || !snapshot.handsFree) return;
      session.link?.microphone(false);
      if (turn?.automatic) clearTurn();
      handsFreeMode = undefined;
      update({ ...snapshot, handsFree: false, ...(!turn && { phase: "ready", status: "Microphone muted after inactivity" }) });
      return;
    }
    if (packet.type === "speech-start") {
      const link = session.link;
      if (!link || !snapshot.handsFree || snapshot.switchingMode) return;
      clearTurn();
      turn = newTurn(packet.turn, true);
      const { confirmation, deciding } = snapshot;
      update({
        handsFree: true,
        phase: "listening",
        status: "Listening…",
        ...(confirmation && (deciding || options.spokenDecisions) && { deciding: deciding ?? false, confirmation }),
      });
      if (connection !== session || turn?.id !== packet.turn) return;
      void sendScreen(link, packet.turn, options.getScreenContext);
      return;
    }
    const active = turn;
    if (!active || packet.turn !== active.id) return;
    if (packet.type === "speech-end") {
      if (snapshot.handsFree)
        update({
          ...snapshot,
          phase: "thinking",
          status: "Waiting for reply…",
        });
      return;
    }
    if (packet.type === "turn-end") {
      if (snapshot.handsFree) endTurn(packet.status);
      return;
    }
    if (snapshot.phase !== "thinking") return;
    if (packet.type === "caption") {
      update(
        packet.role === "user"
          ? { ...snapshot, userCaption: packet.text }
          : { ...snapshot, assistantCaption: packet.text },
      );
    } else if (packet.type === "confirmation") {
      if (
        options.decide &&
        !matchesCard(snapshot.confirmation, packet.confirmation)
      )
        update({
          ...snapshot,
          confirmation: packet.confirmation,
          decisionError: "",
        });
    } else if (packet.type === "spoken-decision") {
      const card = snapshot.confirmation;
      if (options.spokenDecisions && matchesCard(card, packet) &&
          options.isConfirmationVisible?.(card))
        void submitDecision(card, packet.decision, "voice");
    } else if (packet.type === "confirmation-dismissed") {
      if (matchesCard(snapshot.confirmation, packet)) clearConfirmation();
    } else if (active.uiCalls.size < 8 && !active.uiCalls.has(packet.id)) {
      active.uiCalls.add(packet.id);
      void sendUiResult(
        session,
        active.controller.signal,
        actions.get(packet.name),
        packet,
      );
    }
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
    if (!session || !active || snapshot.handsFree) return;
    active.released = true;
    if (snapshot.phase !== "listening") return;
    clearTimeout(active.timer);
    session.link?.microphone(false);
    update({ ...snapshot, phase: "thinking", status: "Waiting for reply…" });
    await waitForTurn(session, active, {
      type: "finish",
      id: crypto.randomUUID(),
      turn: active.id,
    });
  }

  async function submitText(text: string) {
    const session = connection;
    const value = text.trim();
    if (
      !session?.link ||
      snapshot.phase !== "ready" ||
      snapshot.deciding ||
      snapshot.switchingMode ||
      !value ||
      value.length > maxTypedUtteranceChars
    )
      return;
    const active = newTurn(crypto.randomUUID());
    const screen = options.getScreenContext?.() ?? {};
    turn = active;
    update({ ...snapshot, phase: "thinking", status: "Waiting for reply…" });
    await waitForTurn(session, active, {
      type: "typed",
      id: active.id,
      text: value,
      screen,
    });
  }

  async function waitForTurn(
    session: Connection,
    active: Turn,
    packet: Extract<BrowserPacket, { type: "finish" | "typed" }>,
  ) {
    try {
      const receipt = await request(session, packet, 90_000);
      if (turn !== active) return;
      if (receipt !== "done" && receipt !== "silence" && receipt !== "failed")
        throw new Error("Unexpected turn receipt");
      endTurn(receipt);
    } catch {
      if (turn === active)
        close("Turn ended unexpectedly. Connect to try again.");
    }
  }

  function endTurn(result: TurnStatus) {
    clearTurn();
    const status = {
      done: snapshot.handsFree ? "Hands-free ready" : "Ready",
      silence: "No speech detected",
      failed: "Turn failed. Try again.",
      interrupted: "Reply interrupted",
    }[result];
    update({ ...snapshot, phase: "ready", status });
  }

  async function setHandsFree(enabled: boolean) {
    const session = connection;
    const link = session?.link;
    if (
      !session ||
      !link ||
      snapshot.switchingMode ||
      enabled === !!snapshot.handsFree ||
      (enabled && snapshot.phase !== "ready")
    )
      return;
    if (!enabled) {
      link.microphone(false);
      clearTurn();
    }
    update({
      ...snapshot,
      switchingMode: true,
      status: enabled ? "Starting hands-free…" : "Stopping hands-free…",
    });
    try {
      const id = crypto.randomUUID();
      const status = await request(
        session,
        { type: "mode", id, handsFree: enabled },
        5_000,
      );
      if (connection !== session) return;
      if (status === "ready") {
        handsFreeMode = enabled ? id : undefined;
        update({
          ...snapshot,
          handsFree: enabled,
          switchingMode: false,
          phase: "ready",
          status: enabled ? "Hands-free ready" : "Ready",
        });
        if (connection === session) link.microphone(enabled);
      } else if (enabled && status === "failed") {
        update({
          ...snapshot,
          switchingMode: false,
          status: "Hands-free unavailable",
        });
      } else {
        throw new Error("Mode change rejected");
      }
    } catch {
      if (connection === session)
        close("Could not change microphone mode. Connect to try again.");
    }
  }

  async function start() {
    const session = connection;
    if (
      !session?.link ||
      snapshot.phase !== "ready" ||
      snapshot.deciding ||
      snapshot.handsFree ||
      snapshot.switchingMode
    )
      return;
    const active = newTurn(crypto.randomUUID());
    turn = active;
    const { confirmation } = snapshot;
    const waiting = options.spokenDecisions && confirmation ? { confirmation } : {};
    update({ ...waiting, phase: "starting", status: "Starting microphone…" });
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
      update({ ...waiting, phase: "listening", status: "Listening…" });
      if (active.released) await finish();
      else active.timer = setTimeout(() => void finish(), 30_000);
    } catch {
      if (turn === active)
        close("Could not start recording. Connect to try again.");
    }
  }

  function clearConfirmation() {
    const { confirmation: _card, decisionError: _error, ...state } = snapshot;
    update(state);
  }

  async function submitDecision(card: Confirmation, decision: Decision, source: DecisionSource) {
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
      await options.decide(card, decision, session.controller.signal, source);
      if (connection !== session) return;
      if (snapshot.confirmation !== card)
        return update({ ...snapshot, deciding: false });
      const { confirmation: _card, deciding: _busy, decisionError: _error, ...state } = snapshot;
      update(state);
    } catch {
      if (connection === session)
        update({
          ...snapshot,
          deciding: false,
          decisionError:
            snapshot.confirmation === card
              ? "Decision could not be verified. Try this card again."
              : "",
        });
    }
  }

  return {
    connect,
    disconnect: () => close("Disconnected. Connect to try again."),
    start,
    finish,
    submitText,
    setHandsFree,
    decide: (card: Confirmation, decision: Decision) => submitDecision(card, decision, "tap"),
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
