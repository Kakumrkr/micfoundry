import type { VoiceClient } from "./client.js";
import type { Confirmation } from "./protocol.js";

/** Render one host proposal and bind its buttons to the displayed revision. */
export function mountConfirmationCard(root: HTMLElement, client: VoiceClient) {
  const document = root.ownerDocument;
  const title = document.createElement("h2");
  title.textContent = "Review this action";
  const action = document.createElement("p");
  const input = document.createElement("pre");
  const yes = document.createElement("button");
  yes.type = "button";
  yes.textContent = "Confirm";
  const no = document.createElement("button");
  no.type = "button";
  no.textContent = "Decline";
  const error = document.createElement("p");
  error.setAttribute("role", "status");
  root.replaceChildren(title, action, input, yes, no, error);
  let displayed: Confirmation | undefined;
  const render = () => {
    const { confirmation, deciding, decisionError } = client.getSnapshot();
    root.hidden = !confirmation;
    yes.disabled = no.disabled = deciding === true;
    error.textContent = decisionError ?? "";
    if (displayed === confirmation) return;
    displayed = confirmation;
    action.textContent = confirmation?.readBack ?? confirmation?.action ?? "";
    input.hidden = !!confirmation?.readBack;
    input.textContent = confirmation && !input.hidden
      ? JSON.stringify(confirmation.input, null, 2)
      : "";
    yes.onclick = confirmation
      ? () => void client.decide(confirmation, "yes")
      : null;
    no.onclick = confirmation
      ? () => void client.decide(confirmation, "no")
      : null;
  };
  const unsubscribe = client.subscribe(render);
  render();
  return () => {
    unsubscribe();
    yes.onclick = no.onclick = null;
    root.replaceChildren();
    root.hidden = true;
  };
}
