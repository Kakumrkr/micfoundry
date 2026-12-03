export const voiceTopic = "voice-toolkit.v1";
const maxBytes = 12 * 1024;
export const maxTypedUtteranceChars = 2_000;

export type JsonValue =
  | null
  | boolean
  | number
  | string
  | readonly JsonValue[]
  | JsonObject;
export type JsonObject = { readonly [field: string]: JsonValue };

export interface Confirmation {
  readonly request: string;
  readonly proposal: string;
  readonly action: string;
  readonly input: JsonObject;
  readonly operation?: "undo";
  readonly readBack?: string;
  readonly preview?: JsonValue;
}

export type Decision = "yes" | "no";
export type DecisionSource = "voice" | "tap";
type CardReference = {
  request: string;
  proposal: string;
  operation?: "undo";
};

/** Compare a decision or update with the exact displayed proposal. */
export function matchesCard(
  card: Confirmation | undefined,
  reference: CardReference,
): card is Confirmation {
  return !!card && card.request === reference.request &&
    card.proposal === reference.proposal && card.operation === reference.operation;
}
export type UiResult = { ok: true; value: JsonValue } | { ok: false };

export type BrowserPacket =
  | { type: "ready"; id: string }
  | { type: "finish"; id: string; turn: string }
  | { type: "start"; id: string; screen: JsonObject }
  | { type: "typed"; id: string; text: string; screen: JsonObject }
  | { type: "mode"; id: string; handsFree: boolean }
  | { type: "screen"; id: string; turn: string; screen: JsonObject }
  | { type: "ui-result"; turn: string; id: string; result: UiResult };

export type Receipt =
  | "ready"
  | "waiting"
  | "recording"
  | "done"
  | "silence"
  | "failed";

export type WorkerEvent =
  | { type: "caption"; role: "user" | "assistant"; text: string }
  | { type: "confirmation"; confirmation: Confirmation }
  | ({ type: "spoken-decision"; decision: Decision } & CardReference)
  | ({ type: "confirmation-dismissed" } & CardReference);

export type WorkerPacket =
  | { type: "receipt"; id: string; status: Receipt }
  | { type: "hands-free-idle"; id: string }
  | { type: "speech-start"; turn: string }
  | { type: "speech-end"; turn: string }
  | { type: "turn-end"; turn: string; status: TurnStatus }
  | (WorkerEvent & { turn: string })
  | {
      type: "ui-call";
      turn: string;
      id: string;
      name: string;
      input: JsonObject;
    };

export type TurnStatus = "done" | "silence" | "failed" | "interrupted";

function turnStatus(value: unknown): value is TurnStatus {
  return (
    value === "done" ||
    value === "silence" ||
    value === "failed" ||
    value === "interrupted"
  );
}

function object(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function id(value: unknown): value is string {
  return typeof value === "string" && value.length > 0 && value.length <= 256;
}

/** Encode a packet for the voice data channel. */
export function encodePacket(
  packet: BrowserPacket | WorkerPacket,
): Uint8Array<ArrayBuffer> {
  const bytes = new TextEncoder().encode(JSON.stringify(packet));
  if (bytes.length > maxBytes)
    throw new Error("Voice message exceeds size limit");
  return bytes;
}

function decode(data: Uint8Array) {
  if (data.length > maxBytes) return;
  try {
    const value: unknown = JSON.parse(
      new TextDecoder("utf-8", { fatal: true }).decode(data),
      (_key, field: unknown) => {
        if (typeof field === "number" && !Number.isFinite(field))
          throw new Error("Expected finite JSON number");
        return typeof field === "object" && field !== null
          ? Object.freeze(field)
          : field;
      },
    );
    if (object(value)) return value;
  } catch {
    // Ignore malformed packets from the room.
  }
}

/** Decode and validate a packet from the browser. */
export function readBrowserPacket(data: Uint8Array): BrowserPacket | undefined {
  const value = decode(data);
  if (!value || !id(value.id)) return;
  switch (value.type) {
    case "ready":
      return { type: value.type, id: value.id };
    case "mode":
      if (typeof value.handsFree === "boolean")
        return { type: "mode", id: value.id, handsFree: value.handsFree };
      return;
    case "screen":
      if (id(value.turn) && object(value.screen))
        return {
          type: "screen",
          id: value.id,
          turn: value.turn,
          screen: value.screen as JsonObject,
        };
      return;
    case "finish":
      if (id(value.turn))
        return { type: "finish", id: value.id, turn: value.turn };
      return;
    case "start":
      if (object(value.screen))
        return {
          type: "start",
          id: value.id,
          screen: value.screen as JsonObject,
        };
      return;
    case "typed":
      if (
        typeof value.text === "string" &&
        value.text.length <= maxTypedUtteranceChars &&
        value.text.trim() &&
        object(value.screen)
      )
        return {
          type: "typed",
          id: value.id,
          text: value.text.trim(),
          screen: value.screen as JsonObject,
        };
      return;
    case "ui-result":
      if (!id(value.turn) || !object(value.result)) return;
      if (value.result.ok === false) {
        return {
          type: "ui-result",
          id: value.id,
          turn: value.turn,
          result: { ok: false },
        };
      }
      if (value.result.ok === true && Object.hasOwn(value.result, "value"))
        return {
          type: "ui-result",
          id: value.id,
          turn: value.turn,
          result: { ok: true, value: value.result.value as JsonValue },
        };
  }
}

/** Decode and validate a packet from the worker. */
export function readWorkerPacket(data: Uint8Array): WorkerPacket | undefined {
  const value = decode(data);
  if (!value) return;
  if (value.type === "hands-free-idle" && id(value.id))
    return { type: value.type, id: value.id };
  if (value.type === "receipt" && id(value.id)) {
    const { status } = value;
    if (
      status === "ready" ||
      status === "waiting" ||
      status === "recording" ||
      status === "done" ||
      status === "silence" ||
      status === "failed"
    )
      return { type: "receipt", id: value.id, status };
  }
  if (!id(value.turn)) return;
  switch (value.type) {
    case "speech-start":
    case "speech-end":
      return { type: value.type, turn: value.turn };
    case "turn-end":
      if (turnStatus(value.status))
        return { type: "turn-end", turn: value.turn, status: value.status };
      return;
    case "caption":
      if (
        (value.role === "user" || value.role === "assistant") &&
        typeof value.text === "string"
      )
        return {
          type: "caption",
          turn: value.turn,
          role: value.role,
          text: value.text,
        };
      return;
    case "confirmation": {
      const card = value.confirmation;
      if (
        object(card) &&
        id(card.request) &&
        id(card.proposal) &&
        id(card.action) &&
        object(card.input) &&
        (card.operation === undefined || card.operation === "undo") &&
        (card.readBack === undefined || typeof card.readBack === "string")
      )
        return {
          type: "confirmation",
          turn: value.turn,
          confirmation: Object.freeze({
            request: card.request,
            proposal: card.proposal,
            action: card.action,
            input: card.input as JsonObject,
            ...(card.operation && { operation: card.operation }),
            ...(card.readBack !== undefined && { readBack: card.readBack }),
            ...(card.preview !== undefined && { preview: card.preview as JsonValue }),
          }),
        };
      return;
    }
    case "spoken-decision":
    case "confirmation-dismissed": {
      if (!id(value.request) || !id(value.proposal) ||
          (value.operation !== undefined && value.operation !== "undo")) return;
      const card: CardReference & { turn: string } = {
        turn: value.turn,
        request: value.request,
        proposal: value.proposal,
        ...(value.operation && { operation: value.operation }),
      };
      if (value.type === "confirmation-dismissed")
        return { type: value.type, ...card };
      if (value.decision === "yes" || value.decision === "no")
        return { type: value.type, ...card, decision: value.decision };
      return;
    }
    case "ui-call":
      if (id(value.id) && id(value.name) && object(value.input))
        return {
          type: "ui-call",
          turn: value.turn,
          id: value.id,
          name: value.name,
          input: value.input as JsonObject,
        };
  }
}
