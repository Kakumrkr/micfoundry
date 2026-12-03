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

Use a fresh host-generated turn ID for each user message and reuse it for retries of that message. Pass prior user, assistant and paired tool messages from the same signed-in session. `outcome.messages` contains the messages added by the turn. Set `context` to a short host-provided description such as the workplace, current date and signed-in name. The action server checks current permissions on every request.

For `reply`, show the text. For `confirmation`, display the exact `state.action` and `state.input`. Send the user’s yes or no with the displayed request and proposal IDs through the host’s trusted interaction route. For a correction, revise that proposal and display the new details. For `status`, display the recorded host outcome. [Host routes and decision protocol](../action-server/README.md#mount-in-the-host-backend)

Run `pnpm check` at the repository root to replay the inventory scenarios. On the benchmark PC, after building the packages, run `.\bench\windows.ps1 -TextEval` to run the lookup and confirmed rename with the cached Qwen model. Add `-Prepare` on first use to fetch the benchmark assets.

## Add voice and screen actions

Import `joinVoiceRoom` and `createVoiceReply` from `@voice-toolkit/agent-core/voice`. Bind the room token and expected listener identity to the same user and tenant as your `send` adapter. Pass the app's permitted host tools and a separate list of UI tools with distinct names.

```ts
const leave = await joinVoiceRoom({
  url, token: workerToken, listener: listenerIdentity,
  reply: createVoiceReply({ speech, model, tools, uiTools, send }),
});
```

The speech adapter declares its training and retention policy and supplies `transcribe` and `synthesize`. The worker receives mono 16 kHz PCM. `synthesize(text, signal)` yields mono 24 kHz `Int16Array` chunks through an async iterable. The worker sends each chunk as it arrives. Typed and spoken turns share the same tool loop, captions and playback. The worker speaks the host's exact read-back and the browser submits decisions to the authenticated host. [Local wiring](../salon-desk/demo/live.mjs)

Each room has one conversation in memory. A disconnect or `leave()` clears it. The room keeps the latest offered choices and pending proposal when it drops older turns to fit the prompt. The default budget is 6,000 tokens for local rooms. Use `budgetTokens: hostedConversationBudget` for the 2,500-token hosted budget. A trace reports prompt tokens for each model request, using the provider count when available and a character-based estimate otherwise.

Supply a room-local `SpeechDetector` to accept hands-free turns. On speech onset the worker cancels the previous turn and clears queued playback. Streaming recognizers can supply `openTranscription(signal)` so the room forwards accepted mic frames while the user speaks. Set `handsFreeIdleMs` to stop capture and notify the browser after inactivity. Supply optional 24 kHz PCM `filler` for waits after recognition, and a `trace` callback for timing-only events. The worker's reply audio mark measures frames queued for LiveKit. [Hosted wiring](demo/hosted.mjs)

Set `spokenDecisions: true` in `createVoiceReply` for an opted-in host and browser. The room waits for read-back playback to finish before treating speech as a decision. A correction can revise the pending request. This also exposes the reserved worker tools `recentChanges` and `undoChange`, which use the host's `history` operation. The browser sends any confirmed undo through the trusted user route. [Browser setup](../browser-sdk/README.md)

Provide `predictRead(screen)` to start a likely host read alongside recognition. The host allows only reads that require no confirmation, and the worker checks the live grant and recorded proposal when the model asks for the same action and inputs. Forward the optional `signal` from `send(command, signal)` to the host request so interruption can cancel pending transport work. [Host contract](../action-server/README.md)
