# Add voice to a web app

Create one client for the signed-in session. The host issues a short-lived LiveKit URL and token for that user and room. Give reply audio a container and connect from a click so the browser can grant microphone and playback access. Call `client.submitText(text)` when ready to send typed input through the same session. For an opt-in inspector, use `mountVoiceDevtools(root, { enabled: true })` from `@voice-toolkit/browser-sdk/devtools` and feed its `update` method a session-scoped view from your host. [Salon example](../salon-desk/demo/app.js)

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

`getCredentials` should obtain a token for the current principal. `postUserDecision` should send an authenticated, CSRF-protected POST to the host's trusted user route and reject on a failed response. Show the returned status, including an uncertain outcome. To accept speech, set `spokenDecisions: true` in the browser, worker and server. Supply `isConfirmationVisible(card)` to verify that the exact card object is rendered and on screen. The decision callback receives `source` as its fourth argument. Send it with `operation: card.operation ?? "decide"`, `request`, `proposal` and `decision`. Render `card.readBack` when supplied.

Use `client.setHandsFree(true)` to opt in and `snapshot.handsFree` and `snapshot.switchingMode` for the toggle. The worker acknowledges the mode before the SDK enables the mic. Call `client.setHandsFree(false)` to mute. For push-to-talk, release on blur. Disconnect when the page becomes hidden, on sign-out or on tenant change. On unmount, call `unsubscribe()` and `unmountCard()`. [Demo wiring](demo/client.js)

The SDK captures a small screen snapshot per turn, including on detected speech. Register browser actions such as selecting a tab or scrolling, validate inputs and honor the abort signal when a turn is interrupted. Match the worker's UI tool declarations by name. The snapshot provides phase, status, completed captions and the current confirmation. Send privileged changes through the host action server. [Worker setup](../agent-core/README.md#add-voice-and-screen-actions)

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
    {confirmation && <section><p>{confirmation.readBack ?? confirmation.action}</p>
      {!confirmation.readBack && <pre>{JSON.stringify(confirmation.input, null, 2)}</pre>}
      <button disabled={deciding} onClick={() => void decide(confirmation, "yes")}>Confirm</button>
      <button disabled={deciding} onClick={() => void decide(confirmation, "no")}>Decline</button>
      <p role="status">{decisionError}</p>
    </section>}</section>;
}
```
