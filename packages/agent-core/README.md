# Run a text turn

Start a local llama.cpp server with tool calling enabled. In your worker, pass the local chat completions endpoint, the served model name and the deployment’s actual training and retention policy. The worker requires a never-train declaration. A retaining deployment also needs the host’s explicit `allowRetention` opt-in for that turn.

```ts
import { localModel, runTextTurn } from "@voice-toolkit/agent-core";

const model = localModel({
  endpoint: "http://127.0.0.1:8080/v1/chat/completions",
  model: "local-qwen",
  policy: { trainsOnData: false, retainsData: false },
});
const outcome = await runTextTurn({
  model, turnId, conversation: [{ role: "user", content: text }],
  tools: manifest.toMcpTools().tools.filter(tool => grants.includes(tool.name)),
  send: command => fetch(hostActionUrl, {
    method: "POST", redirect: "error",
    headers: { authorization: userToken, "content-type": "application/json" },
    body: JSON.stringify(command),
  }),
});
```

Use a fresh host-generated turn ID for each user message and reuse it for retries of that message. Supply conversation history only from the same signed-in user and workplace. The worker holds messages in memory for the duration of the call. The action server checks current permissions on every request.

For `reply`, show the text. For `confirmation`, display the exact `state.action` and `state.input`. Send the user’s yes or no with the displayed request and proposal IDs through the host’s trusted interaction route. For a correction, revise that proposal and display the new details. For `status`, display the recorded host outcome. [Host routes and decision protocol](../action-server/README.md#mount-in-the-host-backend)

Run `pnpm check` at the repository root to replay the inventory scenarios. On the benchmark PC, after building the packages, run `.\bench\windows.ps1 -TextEval` to run the lookup and confirmed rename with the cached Qwen model. Add `-Prepare` on first use to fetch the benchmark assets.
