# Add voice to a web app

```sh
npm install @micfoundry/browser-sdk
```

Play a recorded caption in a browser module using your app's bundler.

```js
import { createReplayTransport, createVoiceClient } from "@micfoundry/browser-sdk";

const client = createVoiceClient({
  transport: createReplayTransport({ version: 1, exchanges: [{
    request: { type: "typed", id: "hello", text: "Hi", screen: {} },
    frames: [
      { atMs: 0, packet: { type: "caption", turn: "hello", role: "assistant", text: "Hello!" } },
      { atMs: 0, packet: { type: "receipt", id: "hello", status: "done" } },
    ],
  }] }),
});

await client.connect();
await client.submitText("Hi");
const caption = document.createElement("p");
caption.textContent = client.getSnapshot().assistantCaption ?? "";
document.body.append(caption);
client.disconnect();
```

## Connect a live session

Create one client for the signed-in session using `createLiveKitTransport({ audio, workerIdentity, getCredentials })`. Give reply audio a container and connect from a click. Use `client.start()` and `client.finish()` for push-to-talk. Use `mountConfirmationCard(root, client)` to render a proposal and `client.subscribe(listener)` to follow state. [MicFoundry docs](https://github.com/Kakumrkr/voice-toolkit#add-voice-to-your-app) · [Salon example](https://github.com/Kakumrkr/voice-toolkit/blob/main/packages/salon-desk/demo/app.js)

`getCredentials` should obtain a token for the current principal. `postUserDecision` should send an authenticated, CSRF-protected POST to the host's trusted user route and reject on a failed response. Show the returned status, including an uncertain outcome. To accept speech, set `spokenDecisions: true` in the browser, worker and server. Supply `isConfirmationVisible(card)` to verify that the exact card object is rendered and on screen. The decision callback receives `source` as its fourth argument. Send it with `operation: card.operation ?? "decide"`, `request`, `proposal` and `decision`. Render `card.readBack` when supplied.

Use `client.setHandsFree(true)` to opt in and `snapshot.handsFree` and `snapshot.switchingMode` for the toggle. The worker acknowledges the mode before the SDK enables the mic. Call `client.setHandsFree(false)` to mute. For push-to-talk, release on blur. Disconnect when the page becomes hidden, on sign-out or on tenant change. Remove the subscription and confirmation card on unmount.

The SDK captures a small screen snapshot per turn, including on detected speech. Register browser actions such as selecting a tab or scrolling, validate inputs and honor the abort signal when a turn is interrupted. Match the worker's UI tool declarations by name. The snapshot provides phase, status, completed captions and the current confirmation. Send privileged changes through the host action server. [Worker setup](https://github.com/Kakumrkr/voice-toolkit/tree/main/packages/agent-core#add-voice-and-screen-actions)

## React

Install React 18 or 19 in your app and import hooks from the React entry point. Reuse the same client for the lifetime of the signed-in session.

```tsx
import { useCaptions, useConfirmation, useVoice } from "@micfoundry/browser-sdk/react";
import type { VoiceClient } from "@micfoundry/browser-sdk";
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
