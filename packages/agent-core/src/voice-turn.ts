import type {
  Confirmation,
  JsonObject,
  UiResult,
  WorkerEvent,
} from "@micfoundry/browser-sdk/protocol";
import { addAbortSignal, Readable } from "node:stream";
import type { Conversation } from "./conversation.js";
import {
  type Mark,
  prefetchRead,
  type ReadPrediction,
  runTextTurn,
  type Tool,
} from "./index.js";
import { speechClauses } from "./speech-clauses.js";
import {
  armAfterPlayback,
  handleSpokenConfirmation,
  presentConfirmation,
} from "./spoken-confirmation.js";

export interface VoiceSpeech {
  policy: { trainsOnData: false; retainsData: boolean };
  transcribe(samples: Int16Array, signal: AbortSignal): Promise<string>;
  synthesize(
    text: string,
    signal: AbortSignal,
  ): AsyncIterable<Int16Array>;
}

export interface VoiceTranscription {
  push(samples: Int16Array): void;
  finish(): Promise<string>;
}

export interface SpeechDetector {
  /** Accept 16 kHz mono PCM. Return gated frames or a completed segment. */
  accept(samples: Int16Array):
    | {
        started?: boolean;
        audio?: readonly Int16Array[];
        ended?: { samples?: Int16Array; trailingMs: number };
      }
    | undefined;
  reset(): void;
}

export interface VoiceTurn {
  id: string;
  screen: JsonObject;
  signal: AbortSignal;
  text?: string;
  transcribe?(): Promise<string>;
  conversation?: Conversation;
  mark?: Mark;
  onReadBackPlayed?(callback: () => void): void;
  emit(event: WorkerEvent): Promise<void>;
  invokeUi(name: string, input: JsonObject): Promise<UiResult>;
}

/** Build the voice reply pipeline for a model, speech adapter and authenticated host. */
export function createVoiceReply(options: {
  speech: VoiceSpeech;
  model: Parameters<typeof runTextTurn>[0]["model"];
  tools: readonly Tool[];
  uiTools?: readonly Tool[];
  send: Parameters<typeof runTextTurn>[0]["send"];
  predictRead?: (screen: JsonObject) => ReadPrediction | undefined;
  context?: string;
  allowRetention?: boolean;
  spokenDecisions?: boolean;
}) {
  if (
    options.speech.policy?.trainsOnData !== false ||
    (options.speech.policy.retainsData !== false &&
      options.allowRetention !== true)
  )
    throw new Error("Speech data policy incompatible with this session");
  return async function* (samples: Int16Array, originalTurn: VoiceTurn) {
    const controller = new AbortController();
    const signal = AbortSignal.any([originalTurn.signal, controller.signal]);
    const turn = { ...originalTurn, signal };
    const phrases = addAbortSignal(signal, new Readable({ objectMode: true, read() {} }));
    const clauses = speechClauses((text) => phrases.push(text));
    const finished = answer(samples, turn, clauses.add.bind(clauses)).then(
      (reply) => {
        if (reply) clauses.finish(reply.text);
        phrases.push(null);
        return reply;
      },
      (error) => {
        phrases.destroy(error);
        controller.abort(error);
      },
    );
    let heard = false;
    try {
      for await (const phrase of phrases as AsyncIterable<string>) {
        signal.throwIfAborted();
        const started = performance.now();
        for await (const chunk of options.speech.synthesize(phrase, signal)) {
          signal.throwIfAborted();
          if (!chunk.length) continue;
          if (!heard) turn.mark?.("tts-first-audio", started);
          heard = true;
          yield chunk;
        }
      }
      const reply = await finished;
      signal.throwIfAborted();
      if (heard && reply?.arm) armAfterPlayback(originalTurn, reply.arm);
    } catch (error) {
      signal.throwIfAborted();
      throw error;
    } finally {
      controller.abort();
      phrases.destroy();
    }
  };

  async function answer(
    samples: Int16Array,
    turn: VoiceTurn,
    onTextDelta: (delta: string | null) => void,
  ) {
    turn.signal.throwIfAborted();
    let prediction: ReadPrediction | undefined;
    try {
      prediction = options.predictRead?.(turn.screen);
    } catch {
      // An unavailable prediction leaves the regular tool loop in charge.
    }
    const prefetched =
      prediction &&
      options.tools.some(({ name }) => name === prediction?.action)
        ? prefetchRead({
            turnId: turn.id,
            read: prediction,
            send: options.send,
            signal: turn.signal,
            ...(turn.mark && { mark: turn.mark }),
          })
        : undefined;
    const sttStarted = performance.now();
    const text = (
      turn.text ?? (await (turn.transcribe?.() ?? options.speech.transcribe(samples, turn.signal)))
    ).trim();
    turn.signal.throwIfAborted();
    if (turn.text === undefined) turn.mark?.("stt-final", sttStarted);
    if (!text) return;
    await turn.emit({ type: "caption", role: "user", text });
    const memory = options.spokenDecisions ? turn.conversation : undefined;
    const next = memory
      ? await handleSpokenConfirmation(turn, memory, text, options.send)
      : { kind: "model" as const };
    if (next.kind === "handled") return;
    if (next.kind === "repeat") {
      await turn.emit({ type: "caption", role: "assistant", text: next.answer });
      return { text: next.answer, arm: memory };
    }
    const outcome = await runTextTurn({
      turnId: turn.id,
      conversation: [
        ...(turn.conversation?.messages ?? []),
        { role: "user", content: text },
      ],
      ...(turn.conversation && { memory: turn.conversation }),
      ...(memory && { changeHistory: true, pendingStatusChecked: true }),
      ...(next.revise && { revise: next.revise }),
      ...(options.context && { context: options.context }),
      tools: options.tools,
      model: options.model,
      allowRetention: options.allowRetention ?? false,
      spokenReply: true,
      onTextDelta,
      signal: turn.signal,
      screen: turn.screen,
      ui: { tools: options.uiTools ?? [], invoke: turn.invokeUi },
      send: options.send,
      ...(prefetched && { prefetched }),
      ...(turn.mark && { mark: turn.mark }),
    });
    turn.signal.throwIfAborted();
    let answer: string;
    let card: Confirmation | undefined;
    if (outcome.kind === "reply") {
      answer = outcome.text;
    } else if (outcome.kind === "confirmation") {
      const { request, proposal, action, input, readBack, preview } = outcome.state;
      card = { request, proposal, action, input, ...(preview !== undefined && { preview }) };
      if (readBack) answer = readBack;
      else {
        const fields = Object.entries(input).map(
          ([key, value]) => `${key}: ${JSON.stringify(value)}`,
        );
        answer = `Please confirm ${action}${fields.length ? ` with ${fields.join(", ")}` : ""}.`;
      }
    } else if (outcome.kind === "history") {
      const latest = outcome.changes[0];
      if (!latest) answer = "There are no completed changes.";
      else if (!outcome.undo) answer = outcome.changes.map(({ readBack }) => readBack).join(" ");
      else if (latest.undo !== "available") answer = "The last change is no longer available to undo.";
      else {
        const { request, proposal, action, undoReadBack } = latest;
        answer = undoReadBack;
        card = { request, proposal, action, operation: "undo" as const, input: {} };
      }
    } else {
      answer = `The host reports ${outcome.state.status}.`;
    }
    turn.conversation?.append(
      text,
      outcome.kind === "reply"
        ? outcome.messages
        : [...outcome.messages, { role: "assistant", content: answer }],
      outcome.kind === "confirmation" ? outcome.state : undefined,
    );
    if (card) {
      if (memory) await presentConfirmation(turn, memory, card, answer);
      else await turn.emit({ type: "confirmation", confirmation: card });
    }
    await turn.emit({ type: "caption", role: "assistant", text: answer });
    return { text: answer, arm: card ? memory : undefined };
  }
}
