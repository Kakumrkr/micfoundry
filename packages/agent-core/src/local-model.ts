import type { ActionInputSchema } from "@micfoundry/action-server";
import { readModelStream, reportedPromptTokens, reportedTotalTokens } from "./model-stream.js";

export interface Tool {
  name: string;
  description: string;
  inputSchema: ActionInputSchema;
  annotations?: { readonly readOnlyHint?: boolean };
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

type Reply = (
  | { text: string }
  | { call: Call; renderResult?(result: unknown): string | undefined }
) & { promptTokens?: number };

export function toolDefinitions(tools: readonly Tool[]) {
  return tools.map(({ name, description, inputSchema }) => ({
    type: "function",
    function: { name, description, parameters: inputSchema },
  }));
}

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

type ProviderPolicy = { trainsOnData: false; retainsData: boolean };
type ModelTransport = (request: Request) => Promise<Response>;
const loopback = new Set(["127.0.0.1", "[::1]", "localhost"]);

/** Connect a worker to a local chat model on a loopback interface. */
export function localModel(options: {
  endpoint: string;
  model: string;
  policy: ProviderPolicy;
  transport?: ModelTransport;
}) {
  const url = new URL(options.endpoint);
  if (
    !["http:", "https:"].includes(url.protocol) ||
    !loopback.has(url.hostname) ||
    url.username ||
    url.password
  )
    throw new Error("Expected a loopback chat completions endpoint");
  return chatModel({
    url,
    body: { model: options.model },
    policy: options.policy,
    transport: options.transport ?? fetch,
  });
}

/** Connect to the hosted demo model after verifying Zero Data Retention. */
export function groqModel(options: {
  apiKey: string;
  zeroDataRetention: true;
  transport?: ModelTransport;
  onUsage?: (totalTokens: number | undefined) => void;
}) {
  if (!options.apiKey || options.zeroDataRetention !== true)
    throw new Error(
      "Groq requires an API key and verified Zero Data Retention",
    );
  return chatModel({
    url: new URL("https://api.groq.com/openai/v1/chat/completions"),
    authorization: `Bearer ${options.apiKey}`,
    body: {
      model: "openai/gpt-oss-20b",
      reasoning_effort: "low",
      include_reasoning: false,
      max_completion_tokens: 512,
    },
    policy: { trainsOnData: false, retainsData: false },
    transport: options.transport ?? fetch,
    onUsage: options.onUsage,
  });
}

/** Connect to a provider's OpenAI-compatible API with a declared never-train policy. */
export function openAiCompatibleModel(options: {
  baseUrl: string;
  apiKey: string;
  model: string;
  policy: ProviderPolicy;
  transport?: ModelTransport;
}) {
  const url = URL.parse(options.baseUrl);
  if (
    !url ||
    (url.protocol !== "https:" && !(url.protocol === "http:" && loopback.has(url.hostname))) ||
    url.username || url.password || url.href.includes("?") || url.href.includes("#")
  ) throw new Error("Expected an HTTPS API base URL or a loopback HTTP base URL");
  if (!options.apiKey?.trim() || !options.model?.trim())
    throw new Error("Expected a provider API key and model name");
  url.pathname = `${url.pathname.replace(/\/+$/, "")}/chat/completions`;
  return chatModel({
    url,
    authorization: `Bearer ${options.apiKey}`,
    body: { model: options.model },
    policy: options.policy,
    transport: options.transport ?? fetch,
  });
}

function chatModel(options: {
  url: URL;
  authorization?: string;
  body: Record<string, string | number | boolean>;
  policy: ProviderPolicy;
  transport: ModelTransport;
  onUsage?: ((totalTokens: number | undefined) => void) | undefined;
}) {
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
      onTextDelta?: (delta: string) => void,
    ) {
      const timeout = AbortSignal.timeout(60_000);
      const request = new Request(options.url, {
        method: "POST",
        redirect: "error",
        signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
        headers: {
          "content-type": "application/json",
          ...(options.authorization && {
            authorization: options.authorization,
          }),
        },
        body: JSON.stringify({
          ...options.body,
          messages,
          temperature: 0,
          parallel_tool_calls: false,
          ...((firstToken || onTextDelta) && {
            stream: true,
            stream_options: { include_usage: true },
          }),
          tools: toolDefinitions(tools),
        }),
      });
      const response = await options.transport(request);
      if (!response.ok) {
        await response.body?.cancel();
        throw new Error(`Chat model returned HTTP ${response.status}`);
      }
      const streamed =
        (firstToken || onTextDelta) &&
        response.headers.get("content-type")?.startsWith("text/event-stream");
      let data: unknown;
      try {
        data = streamed
          ? await readModelStream(response, firstToken ?? (() => {}), request.signal, onTextDelta)
          : await response.json();
      } finally {
        options.onUsage?.(reportedTotalTokens(data));
      }
      const promptTokens = reportedPromptTokens(data);
      return {
        ...parseReply(data),
        ...(promptTokens !== undefined && { promptTokens }),
      };
    },
  };
}
