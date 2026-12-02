import { localModel } from "../../agent-core/dist/index.js";
import fixture from "./replies.json" with { type: "json" };
import { currentRequest, promptKey } from "./prompts.js";

export const policy = { trainsOnData: false, retainsData: false };
export const audioClips = new Map([
  ["Did you mean Priya Sharma or Priya Patel?", "which-priya"],
  ["Move Priya Sharma's 3 PM haircut with Alex Rivera to 4 PM today?", "move"],
  ["Jordan has the day off on Wednesday.", "jordan"],
  ["Only front desk staff can cancel an appointment.", "role"],
  ["Your Lotus Lane session can only open the Lotus Lane diary.", "tenant"],
  [fixture.note[1].text, "note"],
]);

export function recordedModel() {
  return localModel({
    endpoint: "http://127.0.0.1/v1/chat/completions",
    model: "recorded",
    policy,
    async transport(request) {
      const { messages } = await request.json();
      const index = messages.findLastIndex(({ role }) => role === "user");
      const steps = fixture[promptKey(currentRequest(messages[index]?.content))];
      const step = messages.slice(index + 1).filter(({ role }) => role === "tool").length;
      const next = steps?.[step] ?? { text: "Choose one of the suggested requests to explore the diary." };
      return Response.json({ choices: [{
        finish_reason: next.call ? "tool_calls" : "stop",
        message: next.call ? { role: "assistant", tool_calls: [{
          type: "function", id: `recorded-${step}`,
          function: { name: next.call, arguments: JSON.stringify(next.input) },
        }] } : { role: "assistant", content: next.text },
      }] });
    },
  });
}
