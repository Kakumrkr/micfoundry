import { useSyncExternalStore } from "react";
import { initialVoiceSnapshot, type VoiceClient } from "./client.js";

const serverSnapshot = () => initialVoiceSnapshot;

export function useVoice(client: VoiceClient) {
  return useSyncExternalStore(
    client.subscribe,
    client.getSnapshot,
    serverSnapshot,
  );
}

export function useCaptions(client: VoiceClient) {
  const { userCaption, assistantCaption } = useVoice(client);
  return { userCaption, assistantCaption };
}

export function useConfirmation(client: VoiceClient) {
  const { confirmation, deciding, decisionError } = useVoice(client);
  return { confirmation, deciding, decisionError, decide: client.decide };
}
