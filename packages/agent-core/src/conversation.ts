import type { ExecutionStatus } from "@voice-toolkit/action-server";
import type { Confirmation } from "@voice-toolkit/browser-sdk/protocol";
import { type Message, type Tool, toolDefinitions } from "./local-model.js";

export const localConversationBudget = 6_000;
export const hostedConversationBudget = 2_500;

export type SpokenConfirmation = {
  card: Confirmation;
  readBack: string;
  played: boolean;
  reminded: boolean;
};

export function proposalForModel({
  action,
  status,
  input,
  readBack,
  preview,
  result,
}: ExecutionStatus): Pick<
  ExecutionStatus,
  "action" | "status" | "input" | "readBack" | "preview" | "result"
> {
  return {
    action,
    status,
    input,
    ...(readBack !== undefined && { readBack }),
    ...(preview !== undefined && { preview }),
    result,
  };
}

export function estimatePromptTokens(
  messages: readonly Message[],
  tools: readonly Tool[],
) {
  return estimateTokens({ messages, tools: toolDefinitions(tools) });
}

function estimateTokens(value: unknown) {
  return Math.ceil(JSON.stringify(value).length / 4);
}

/** Own one conversation per signed-in page session. Clear it when that session ends. */
export function createConversation({ budgetTokens }: { budgetTokens: number }) {
  if (!Number.isSafeInteger(budgetTokens) || budgetTokens <= 0)
    throw new Error("Expected a positive conversation token budget");

  const turns: Message[][] = [];
  let choices: readonly unknown[] | undefined;
  let pending: ExecutionStatus | undefined;
  let spokenConfirmation: SpokenConfirmation | undefined;
  let templateOverhead = 0;

  return {
    get messages(): readonly Message[] {
      return turns.flat();
    },
    get references() {
      return {
        ...(choices && { choices }),
        ...(pending && { pendingProposal: pending }),
      };
    },
    refreshProposal(state: ExecutionStatus) {
      if (state.request === pending?.request)
        pending = state.status === "pending" ? state : undefined;
    },
    get spokenConfirmation() {
      return spokenConfirmation;
    },
    set spokenConfirmation(value: SpokenConfirmation | undefined) {
      spokenConfirmation = value;
    },
    append(
      text: string,
      added: readonly Message[],
      proposal?: ExecutionStatus,
    ) {
      for (const message of added) {
        if (message.role !== "tool") continue;
        const result = JSON.parse(message.content);
        const offered = result?.clarify?.choices ?? result?.choices;
        if (Array.isArray(offered) && offered.length) choices = offered;
      }
      if (proposal) pending = proposal;
      turns.push([{ role: "user", content: text }, ...added]);
      while (turns.length && estimateTokens(turns) > budgetTokens)
        turns.shift();
    },
    fit(
      system: Message,
      history: Message[],
      added: readonly Message[],
      tools: readonly Tool[],
    ) {
      let start = 0;
      let expired = 0;
      while (true) {
        const messages = [system, ...history.slice(start), ...added];
        const estimate = estimatePromptTokens(messages, tools);
        if (estimate + templateOverhead <= budgetTokens) {
          history.splice(0, start);
          turns.splice(0, expired);
          return { messages, estimate };
        }
        const next = history.findIndex(
          ({ role }, i) => i > start && role === "user",
        );
        if (next === -1)
          throw new Error("Current turn exceeds the prompt token budget");
        start = next;
        expired++;
      }
    },
    observePrompt(tokens: number, estimate: number) {
      templateOverhead = Math.max(templateOverhead, tokens - estimate);
    },
    clear() {
      turns.length = 0;
      choices = undefined;
      pending = undefined;
      spokenConfirmation = undefined;
      templateOverhead = 0;
    },
  };
}

export type Conversation = ReturnType<typeof createConversation>;
