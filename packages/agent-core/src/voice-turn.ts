import type {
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

export interface VoiceSpeech {
  policy: { trainsOnData: false; retainsData: boolean };
  transcribe(samples: Int16Array, signal: AbortSignal): Promise<string>;
  synthesize(
    text: string,
    signal: AbortSignal,
    firstAudio?: () => void,
  ): Promise<Int16Array>;
}

export interface VoiceTurn {
  id: string;
  screen: JsonObject;
  signal: AbortSignal;
  text?: string;
  conversation?: Conversation;
  mark?: Mark;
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
    const outcome = await runTextTurn({
      turnId: turn.id,
      conversation: [
        ...(turn.conversation?.messages ?? []),
        { role: "user", content: text },
      ],
      ...(turn.conversation && { memory: turn.conversation }),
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
    if (outcome.kind === "reply") {
      answer = outcome.text;
    } else if (outcome.kind === "confirmation") {
      const { request, proposal, action, input, readBack } = outcome.state;
      await turn.emit({
        type: "confirmation",
        confirmation: { request, proposal, action, input },
      });
      if (readBack) answer = readBack;
      else {
        const fields = Object.entries(input).map(
          ([key, value]) => `${key}: ${JSON.stringify(value)}`,
        );
        answer = `Please confirm ${action}${fields.length ? ` with ${fields.join(", ")}` : ""}.`;
      }
    } else {
      answer = `The host reports ${outcome.state.status}.`;
    }
    await turn.emit({ type: "caption", role: "assistant", text: answer });
    turn.signal.throwIfAborted();
    turn.conversation?.append(
      text,
      outcome.kind === "reply"
        ? outcome.messages
        : [...outcome.messages, { role: "assistant", content: answer }],
      outcome.kind === "confirmation" ? outcome.state : undefined,
    );
    const ttsStarted = performance.now();
    let marked = false;
    const firstAudio = () => {
      if (marked || turn.signal.aborted) return;
      marked = true;
      turn.mark?.("tts-first-audio", ttsStarted);
    };
    const audio = await options.speech.synthesize(
      answer,
      turn.signal,
      firstAudio,
    );
    turn.signal.throwIfAborted();
    if (audio.length) firstAudio();
    return audio;
  };
}
