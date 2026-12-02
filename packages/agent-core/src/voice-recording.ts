import type {
  JsonObject,
  TurnStatus,
} from "@voice-toolkit/browser-sdk/protocol";
import type { TurnStage } from "./index.js";
import type { VoiceTranscription } from "./voice-turn.js";

type Stage =
  | TurnStage
  | "speech-end"
  | "endpoint"
  | "screen-round-trip"
  | "filler-first-audio"
  | "reply-first-audio"
  | "playout-end"
  | "interrupted";

export interface VoiceLatencyTrace {
  turn: string;
  mode: "push-to-talk" | "hands-free" | "typed";
  status: TurnStatus;
  /** Worker-clock milliseconds relative to the estimated end of speech, when known. */
  stages: readonly {
    stage: Stage;
    atMs: number;
    durationMs?: number;
    promptTokens?: number;
  }[];
}

export type Recording = {
  hasScreen: boolean;
  id: string;
  controller: AbortController;
  automatic: boolean;
  typed: boolean;
  started: number;
  speechEnd?: number;
  screen: Promise<JsonObject>;
  resolveScreen: (screen: JsonObject) => void;
  frames: Int16Array[] | undefined;
  recognition?: VoiceTranscription;
  count: number;
  processing: boolean;
  marks:
    | { stage: Stage; at: number; durationMs?: number; promptTokens?: number }[]
    | undefined;
};

export function mark(
  active: Recording,
  stage: Stage,
  startedAt?: number,
  at = performance.now(),
  promptTokens?: number,
) {
  if (!active.marks || active.controller.signal.aborted) return;
  active.marks.push({
    stage,
    at,
    ...(startedAt !== undefined && { durationMs: at - startedAt }),
    ...(promptTokens !== undefined && { promptTokens }),
  });
}

export function newRecording(
  id: string,
  automatic: boolean,
  tracing: boolean,
  typed = false,
): Recording {
  let resolveScreen!: Recording["resolveScreen"];
  const screen = new Promise<JsonObject>((resolve) => {
    resolveScreen = resolve;
  });
  return {
    id,
    automatic,
    typed,
    started: performance.now(),
    controller: new AbortController(),
    screen,
    resolveScreen,
    hasScreen: false,
    frames: automatic || typed ? undefined : [],
    count: 0,
    processing: false,
    marks: tracing ? [] : undefined,
  };
}

export function buildTrace(
  active: Recording,
  status: TurnStatus,
): VoiceLatencyTrace {
  const origin = active.speechEnd ?? active.started;
  return {
    turn: active.id,
    mode: active.typed
      ? "typed"
      : active.automatic
        ? "hands-free"
        : "push-to-talk",
    status,
    stages: (active.marks ?? [])
      .sort((a, b) => a.at - b.at)
      .map(({ stage, at, durationMs, promptTokens }) => ({
        stage,
        atMs: Math.round(at - origin),
        ...(durationMs !== undefined && { durationMs: Math.round(durationMs) }),
        ...(promptTokens !== undefined && { promptTokens }),
      })),
  };
}
