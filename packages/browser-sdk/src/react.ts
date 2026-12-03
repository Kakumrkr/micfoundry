import { useSyncExternalStore } from "react";
import { initialVoiceSnapshot, type VoiceClient } from "./client.js";

const serverSnapshot = () => initialVoiceSnapshot;

/** Subscribe a React component to the complete voice session state. */
export function useVoice(client: VoiceClient) {
  return useSyncExternalStore(
    client.subscribe,
    client.getSnapshot,
    serverSnapshot,
  );
}

/** Read the current user and assistant captions in React. */
export function useCaptions(client: VoiceClient) {
  const { userCaption, assistantCaption } = useVoice(client);
  return { userCaption, assistantCaption };
}

/** Read the displayed confirmation and submit decisions from React. */
export function useConfirmation(client: VoiceClient) {
  const { confirmation, deciding, decisionError } = useVoice(client);
  return { confirmation, deciding, decisionError, decide: client.decide };
}
