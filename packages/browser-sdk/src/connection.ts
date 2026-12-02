import type { UiHandler, VoiceTransport } from "./client.js";
import type { Turn } from "./client-types.js";
import {
  type BrowserPacket,
  encodePacket,
  type JsonObject,
  type Receipt,
  type WorkerPacket,
} from "./protocol.js";

export type Connection = {
  controller: AbortController;
  link?: Awaited<ReturnType<VoiceTransport["open"]>>;
  pending: Map<string, (status: Receipt) => void>;
};

export function newTurn(id: string, automatic = false): Turn {
  return {
    id,
    automatic,
    released: false,
    controller: new AbortController(),
    uiCalls: new Set(),
  };
}

export async function request(
  session: Connection,
  packet: Exclude<BrowserPacket, { type: "ui-result" | "screen" }>,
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

export async function sendUiResult(
  session: Connection,
  turnSignal: AbortSignal,
  handler: UiHandler | undefined,
  { id, turn, input }: Extract<WorkerPacket, { type: "ui-call" }>,
) {
  const signal = AbortSignal.any([turnSignal, AbortSignal.timeout(4_000)]);
  const envelope = { type: "ui-result", turn, id } as const;
  let bytes: Uint8Array<ArrayBuffer>;
  try {
    if (!handler) throw new Error("UI action unavailable");
    signal.throwIfAborted();
    const value = await handler(input, signal);
    signal.throwIfAborted();
    bytes = encodePacket({ ...envelope, result: { ok: true, value } });
  } catch {
    bytes = encodePacket({ ...envelope, result: { ok: false } });
  }
  if (!turnSignal.aborted) await session.link?.send(bytes).catch(() => {});
}

export async function sendScreen(
  link: NonNullable<Connection["link"]>,
  turn: string,
  getScreenContext: (() => JsonObject) | undefined,
) {
  const envelope = { type: "screen", id: crypto.randomUUID(), turn } as const;
  let bytes: Uint8Array<ArrayBuffer>;
  try {
    bytes = encodePacket({ ...envelope, screen: getScreenContext?.() ?? {} });
  } catch {
    bytes = encodePacket({ ...envelope, screen: {} });
  }
  await link.send(bytes).catch(() => {});
}
