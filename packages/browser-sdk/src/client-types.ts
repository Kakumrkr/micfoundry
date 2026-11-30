import type { Confirmation, JsonObject, JsonValue } from "./protocol.js";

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
  readonly handsFree?: boolean;
  readonly switchingMode?: boolean;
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

export type Turn = {
  id: string;
  released: boolean;
  controller: AbortController;
  uiCalls: Set<string>;
  timer?: ReturnType<typeof setTimeout>;
};
