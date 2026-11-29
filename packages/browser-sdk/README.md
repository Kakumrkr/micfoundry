# Add voice to a web app

Create one client for the signed-in session. The host issues a short-lived LiveKit URL and token for that user and room. Give reply audio a container in the page and connect from a click so the browser can grant microphone and playback access.

```ts
import {
  createLiveKitTransport, createVoiceClient, mountConfirmationCard,
  type UiHandler,
} from "@voice-toolkit/browser-sdk";
const uiActions = new Map<string, UiHandler>([["showCalendar", (input, signal) => {
  signal.throwIfAborted();
  if (input.view !== "week" && input.view !== "day") throw new Error("Invalid view");
  calendar.setView(input.view);
  return { view: calendar.view };
}]]);
const client = createVoiceClient({
  transport: createLiveKitTransport({ audio, workerIdentity: "worker", getCredentials }),
  getScreenContext: () => ({ view: calendar.view, selectedId: calendar.selectedId ?? null }),
  uiActions,
  async decide({ request, proposal }, decision, signal) {
    const result = await postUserDecision({ operation: "decide", request, proposal, decision }, signal);
    showHostOutcome(result);
  },
});
connect.onclick = () => void client.connect();
talk.onpointerdown = (e) => {
  talk.setPointerCapture(e.pointerId);
  void client.start();
};
talk.onpointerup = talk.onpointercancel = talk.onlostpointercapture = client.finish;
const unmountCard = mountConfirmationCard(card, client);
const unsubscribe = client.subscribe(() => showVoiceState(client.getSnapshot()));
```

`getCredentials` should obtain a token for the current principal from the host. `postUserDecision` should send an authenticated, CSRF-protected POST to the host's trusted user route and reject on a failed response. Show its returned status, including an uncertain outcome. The SDK pins buttons to the displayed request and proposal IDs, suppresses concurrent clicks and keeps that card available if the request fails.

The snapshot has the current phase, status, latest user and assistant captions and optional confirmation. Captions arrive as recognition and reply text complete. Release the microphone on blur or when the page becomes hidden. On unmount, call `unsubscribe()` and `unmountCard()`. On sign-out or tenant change, call `client.disconnect()` and create a new client for the next session. [Demo wiring](demo/client.js)

Send selected app state as a small JSON object. It is captured when the user starts a turn. Register only browser operations such as selecting a tab or scrolling, validate their inputs and use the supplied abort signal. Match the worker's separate UI tool declarations by name. Send privileged changes through your existing host action server. [Worker setup](../agent-core/README.md#add-voice-and-screen-actions)

## React

Install React 18 or 19 in your app and import hooks from the React entry point. Reuse the same client for the lifetime of the signed-in session.

```tsx
import { useCaptions, useConfirmation, useVoice } from "@voice-toolkit/browser-sdk/react";
import type { VoiceClient } from "@voice-toolkit/browser-sdk";
function VoiceStatus({ client }: { client: VoiceClient }) {
  const { phase } = useVoice(client);
  const { userCaption, assistantCaption } = useCaptions(client);
  const { confirmation, deciding, decisionError, decide } = useConfirmation(client);
  return <section><p>{phase}</p><p>{userCaption}</p><p>{assistantCaption}</p>
    {confirmation && <section><p>{confirmation.action}</p>
      <pre>{JSON.stringify(confirmation.input, null, 2)}</pre>
      <button disabled={deciding} onClick={() => void decide(confirmation, "yes")}>Confirm</button>
      <button disabled={deciding} onClick={() => void decide(confirmation, "no")}>Decline</button>
      <p role="status">{decisionError}</p>
    </section>}</section>;
}
```
