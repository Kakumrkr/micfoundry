import type {
  Confirmation,
  JsonObject,
  UiResult,
  WorkerEvent,
} from "@voice-toolkit/browser-sdk/protocol";
import type { Conversation } from "./conversation.js";
import {
  type Mark,
  prefetchRead,
  type ReadPrediction,
  runTextTurn,
  type Tool,
} from "./index.js";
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
    firstAudio?: () => void,
  ): Promise<Int16Array>;
}

export interface SpeechDetector {
  /** Accept 16 kHz mono PCM. Return the completed segment without the quiet tail. */
  accept(samples: Int16Array):
    | {
        started?: boolean;
        ended?: { samples: Int16Array; trailingMs: number };
      }
    | undefined;
  reset(): void;
}

export interface VoiceTurn {
  id: string;
  screen: JsonObject;
  signal: AbortSignal;
  text?: string;
  conversation?: Conversation;
  mark?: Mark;
  onReadBackPlayed?(callback: () => void): void;
  emit(event: WorkerEvent): Promise<void>;
  invokeUi(name: string, input: JsonObject): Promise<UiResult>;
}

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
  return async (samples: Int16Array, turn: VoiceTurn) => {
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
      turn.text ?? (await options.speech.transcribe(samples, turn.signal))
    ).trim();
    turn.signal.throwIfAborted();
    if (turn.text === undefined) turn.mark?.("stt-final", sttStarted);
    if (!text) return new Int16Array();
    await turn.emit({ type: "caption", role: "user", text });
    const memory = options.spokenDecisions ? turn.conversation : undefined;
    const next = memory
      ? await handleSpokenConfirmation(turn, memory, text, options.send)
      : { kind: "model" as const };
    if (next.kind === "handled") return new Int16Array();
    if (next.kind === "repeat") {
      const audio = await speak(options.speech, turn, next.answer);
      if (audio.length && memory) armAfterPlayback(turn, memory);
      return audio;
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
    const audio = await speak(options.speech, turn, answer);
    if (audio.length && card && memory) armAfterPlayback(turn, memory);
    return audio;
  };
}

async function speak(speech: VoiceSpeech, turn: VoiceTurn, answer: string) {
  await turn.emit({ type: "caption", role: "assistant", text: answer });
  turn.signal.throwIfAborted();
  const ttsStarted = performance.now();
  let marked = false;
  const firstAudio = () => {
    if (marked || turn.signal.aborted) return;
    marked = true;
    turn.mark?.("tts-first-audio", ttsStarted);
  };
  const audio = await speech.synthesize(answer, turn.signal, firstAudio);
  turn.signal.throwIfAborted();
  if (audio.length) firstAudio();
  return audio;
}
