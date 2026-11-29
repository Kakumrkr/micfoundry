import type {
  JsonObject,
  TurnStatus,
} from "@voice-toolkit/browser-sdk/protocol";
import type { TurnStage } from "./index.js";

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
  mode: "push-to-talk" | "hands-free";
  status: TurnStatus;
  /** Worker-clock milliseconds relative to the estimated end of speech, when known. */
  stages: readonly { stage: Stage; atMs: number; durationMs?: number }[];
}

export type Recording = {
  hasScreen: boolean;
  id: string;
  controller: AbortController;
  automatic: boolean;
  started: number;
  speechEnd?: number;
  screen: Promise<JsonObject>;
  resolveScreen: (screen: JsonObject) => void;
  frames: Int16Array[] | undefined;
  count: number;
  processing: boolean;
  marks: { stage: Stage; at: number; durationMs?: number }[] | undefined;
};

export function mark(
  active: Recording,
  stage: Stage,
  startedAt?: number,
  at = performance.now(),
) {
  if (!active.marks || active.controller.signal.aborted) return;
  active.marks.push({
    stage,
    at,
    ...(startedAt !== undefined && { durationMs: at - startedAt }),
  });
}

export function newRecording(
  id: string,
  automatic: boolean,
  tracing: boolean,
): Recording {
  let resolveScreen!: Recording["resolveScreen"];
  const screen = new Promise<JsonObject>((resolve) => {
    resolveScreen = resolve;
  });
  return {
    id,
    automatic,
    started: performance.now(),
    controller: new AbortController(),
    screen,
    resolveScreen,
    hasScreen: false,
    frames: automatic ? undefined : [],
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
    mode: active.automatic ? "hands-free" : "push-to-talk",
    status,
    stages: (active.marks ?? [])
      .sort((a, b) => a.at - b.at)
      .map(({ stage, at, durationMs }) => ({
        stage,
        atMs: Math.round(at - origin),
        ...(durationMs !== undefined && { durationMs: Math.round(durationMs) }),
      })),
  };
}
