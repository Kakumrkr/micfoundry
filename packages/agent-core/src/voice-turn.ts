import type {
  JsonObject,
  UiResult,
  WorkerEvent,
} from "@voice-toolkit/browser-sdk/protocol";
import { runTextTurn, type Tool } from "./index.js";

export interface VoiceSpeech {
  policy: { trainsOnData: false; retainsData: boolean };
  transcribe(samples: Int16Array, signal: AbortSignal): Promise<string>;
  synthesize(text: string, signal: AbortSignal): Promise<Int16Array>;
}

export interface VoiceTurn {
  id: string;
  screen: JsonObject;
  signal: AbortSignal;
  emit(event: WorkerEvent): Promise<void>;
  invokeUi(name: string, input: JsonObject): Promise<UiResult>;
}

export function createVoiceReply(options: {
  speech: VoiceSpeech;
  model: Parameters<typeof runTextTurn>[0]["model"];
  tools: readonly Tool[];
  uiTools?: readonly Tool[];
  send: Parameters<typeof runTextTurn>[0]["send"];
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
    const text = (await options.speech.transcribe(samples, turn.signal)).trim();
    turn.signal.throwIfAborted();
    if (!text) return new Int16Array();
    await turn.emit({ type: "caption", role: "user", text });
    const outcome = await runTextTurn({
      turnId: turn.id,
      conversation: [{ role: "user", content: text }],
      tools: options.tools,
      model: options.model,
      allowRetention: options.allowRetention ?? false,
      spokenReply: true,
      signal: turn.signal,
      screen: turn.screen,
      ui: { tools: options.uiTools ?? [], invoke: turn.invokeUi },
      send: options.send,
    });
    turn.signal.throwIfAborted();
    let answer: string;
    if (outcome.kind === "reply") {
      answer = outcome.text;
    } else if (outcome.kind === "confirmation") {
      const { request, proposal, action, input } = outcome.state;
      await turn.emit({
        type: "confirmation",
        confirmation: { request, proposal, action, input },
      });
      const fields = Object.entries(input).map(
        ([key, value]) => `${key}: ${JSON.stringify(value)}`,
      );
      answer = `Please confirm ${action}${fields.length ? ` with ${fields.join(", ")}` : ""}.`;
    } else {
      answer = `The host reports ${outcome.state.status}.`;
    }
    await turn.emit({ type: "caption", role: "assistant", text: answer });
    turn.signal.throwIfAborted();
    return options.speech.synthesize(answer, turn.signal);
  };
}
