import type { ActionInputSchema } from "@voice-toolkit/action-server";
import { readModelStream } from "./model-stream.js";

export interface Tool {
  name: string;
  description: string;
  inputSchema: ActionInputSchema;
}

interface Call {
  id: string;
  type: "function";
  function: { name: string; arguments: string };
}

export type Message =
  | { role: "user" | "assistant" | "system"; content: string }
  | { role: "assistant"; content: null; tool_calls: [Call] }
  | { role: "tool"; tool_call_id: string; content: string };

type Reply = { text: string } | { call: Call };

function parseReply(data: unknown): Reply {
  // All model output, including tool names and argument strings, is untrusted.
  const choice = (
    data as {
      choices?: {
        finish_reason?: string;
        message?: {
          role?: string;
          content?: unknown;
          tool_calls?: unknown;
        };
      }[];
    } | null
  )?.choices?.[0];
  const message = choice?.message;
  if (message?.role === "assistant") {
    const calls = message.tool_calls;
    if (
      choice?.finish_reason === "stop" &&
      typeof message.content === "string" &&
      message.content.trim() &&
      (calls == null || (Array.isArray(calls) && !calls.length))
    )
      return { text: message.content };
    if (
      choice?.finish_reason === "tool_calls" &&
      Array.isArray(calls) &&
      calls.length === 1
    ) {
      const [call] = calls;
      if (
        call?.type === "function" &&
        typeof call.id === "string" &&
        call.id &&
        typeof call.function?.name === "string" &&
        typeof call.function.arguments === "string"
      )
        return {
          call: {
            id: call.id,
            type: "function",
            function: {
              name: call.function.name,
              arguments: call.function.arguments,
            },
          },
        };
    }
  }
  throw new Error("Expected one complete model reply or tool call");
}

export function localModel(options: {
  endpoint: string;
  model: string;
  policy: { trainsOnData: false; retainsData: boolean };
  transport?: (request: Request) => Promise<Response>;
}) {
  const url = new URL(options.endpoint);
  if (
    !["http:", "https:"].includes(url.protocol) ||
    !["127.0.0.1", "[::1]", "localhost"].includes(url.hostname) ||
    url.username ||
    url.password
  )
    throw new Error("Expected a loopback chat completions endpoint");
  if (
    options.policy?.trainsOnData !== false ||
    typeof options.policy.retainsData !== "boolean"
  )
    throw new Error("Declare retention and a never-train policy");
  return {
    policy: Object.freeze({ ...options.policy }),
    async complete(
      messages: Message[],
      tools: readonly Tool[],
      signal?: AbortSignal,
      firstToken?: () => void,
    ) {
      const timeout = AbortSignal.timeout(60_000);
      const request = new Request(url, {
        method: "POST",
        redirect: "error",
        signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          model: options.model,
          messages,
          temperature: 0,
          parallel_tool_calls: false,
          ...(firstToken && { stream: true }),
          tools: tools.map(({ name, description, inputSchema }) => ({
            type: "function",
            function: { name, description, parameters: inputSchema },
          })),
        }),
      });
      const response = await (options.transport ?? fetch)(request);
      if (!response.ok)
        throw new Error(`Local model returned HTTP ${response.status}`);
      const streamed =
        firstToken &&
        response.headers.get("content-type")?.startsWith("text/event-stream");
      return parseReply(
        streamed
          ? await readModelStream(response, firstToken)
          : await response.json(),
      );
    },
  };
}
