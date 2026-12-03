import { createInterface } from "node:readline";
import { Readable } from "node:stream";

type Delta = {
  role?: string;
  content?: string | null;
  tool_calls?: {
    index: number;
    id?: string;
    type?: string;
    function?: { name?: string; arguments?: string };
  }[];
};

export function reportedPromptTokens(data: unknown): number | undefined {
  const packet = data as {
    usage?: { prompt_tokens?: unknown };
    x_groq?: { usage?: { prompt_tokens?: unknown } };
  } | null;
  const count =
    packet?.usage?.prompt_tokens ?? packet?.x_groq?.usage?.prompt_tokens;
  if (typeof count === "number" && Number.isSafeInteger(count) && count >= 0)
    return count;
}

export function reportedTotalTokens(data: unknown): number | undefined {
  const packet = data as { usage?: { total_tokens?: number }; x_groq?: { usage?: { total_tokens?: number } } } | null;
  const count = packet?.usage?.total_tokens ?? packet?.x_groq?.usage?.total_tokens;
  if (count !== undefined && Number.isSafeInteger(count) && count >= 0) return count;
}

export async function readModelStream(
  response: Response,
  firstToken: () => void,
  signal: AbortSignal,
  onTextDelta?: (delta: string) => void,
) {
  if (!response.body) throw new Error("Missing model response stream");
  const input = Readable.fromWeb(response.body);
  const lines = createInterface({ input, crlfDelay: Infinity });
  const abort = () => { input.destroy(); lines.close(); };
  signal.addEventListener("abort", abort, { once: true });
  let done = false;
  let tokenSeen = false;
  let finish: string | undefined;
  let content = "";
  let promptTokens: number | undefined;
  let totalTokens: number | undefined;
  let call:
    | {
        id: string;
        type?: string;
        function: { name: string; arguments: string };
      }
    | undefined;
  try {
    signal.throwIfAborted();
    for await (const line of lines) {
      signal.throwIfAborted();
      if (!line.startsWith("data:")) continue;
      const data = line.slice(5).trim();
      if (data === "[DONE]") {
        done = true;
        break;
      }
      const packet = JSON.parse(data) as {
        choices: {
          index: number;
          delta: Delta;
          finish_reason?: string | null;
        }[];
      };
      promptTokens = reportedPromptTokens(packet) ?? promptTokens;
      totalTokens = reportedTotalTokens(packet) ?? totalTokens;
      if (
        !Array.isArray(packet?.choices) ||
        packet.choices.length > 1 ||
        packet.choices.some(({ index }) => index !== 0)
      )
        throw new Error("Invalid streamed model choice");
      const choice = packet.choices[0];
      if (!choice) continue;
      const { delta, finish_reason: reason } = choice;
      if (
        finish ||
        !delta ||
        (delta.role !== undefined && delta.role !== "assistant") ||
        (delta.content != null && typeof delta.content !== "string")
      )
        throw new Error("Invalid streamed model delta");
      content += delta.content ?? "";
      let hasToken = !!delta.content;
      if (delta.tool_calls !== undefined) {
        if (!Array.isArray(delta.tool_calls) || delta.tool_calls.length > 1)
          throw new Error("Expected one streamed tool call");
        for (const fragment of delta.tool_calls) {
          if (
            fragment.index !== 0 ||
            (fragment.type !== undefined && fragment.type !== "function") ||
            (fragment.id !== undefined && typeof fragment.id !== "string") ||
            (fragment.function?.name !== undefined &&
              typeof fragment.function.name !== "string") ||
            (fragment.function?.arguments !== undefined &&
              typeof fragment.function.arguments !== "string")
          )
            throw new Error("Invalid streamed tool call");
          call ??= { id: "", function: { name: "", arguments: "" } };
          if (fragment.type) call.type = fragment.type;
          call.id += fragment.id ?? "";
          call.function.name += fragment.function?.name ?? "";
          call.function.arguments += fragment.function?.arguments ?? "";
          hasToken ||= !!(
            fragment.function?.name || fragment.function?.arguments
          );
        }
      }
      if (!tokenSeen && hasToken) {
        tokenSeen = true;
        firstToken();
      }
      if (!call && delta.content) onTextDelta?.(delta.content);
      if (reason) finish = reason;
    }
  } finally {
    signal.removeEventListener("abort", abort);
    lines.close();
    input.destroy();
  }
  signal.throwIfAborted();
  if (!done || !finish) throw new Error("Incomplete model response stream");
  return {
    usage: { prompt_tokens: promptTokens, total_tokens: totalTokens },
    choices: [
      {
        finish_reason: finish,
        message: {
          role: "assistant",
          content,
          tool_calls: call ? [call] : undefined,
        },
      },
    ],
  };
}
