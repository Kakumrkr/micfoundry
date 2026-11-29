import {
  createLiveKitTransport,
  createVoiceClient,
  mountConfirmationCard,
} from "/sdk/index.js";

const connect = document.querySelector("#connect");
const disconnect = document.querySelector("#disconnect");
const talk = document.querySelector("#talk");
const handsFree = document.querySelector("#hands-free");
const status = document.querySelector("#status");
const user = document.querySelector("#user-caption");
const assistant = document.querySelector("#assistant-caption");
const label = document.querySelector("#board");
const decisionResult = document.querySelector("#decision-result");
const views = [...document.querySelectorAll("[data-view]")];
let view = "Today";
let keyboardHeld = false;
const access = location.hash.slice(1);
history.replaceState(null, "", "/");
const headers = { authorization: `Bearer ${access}` };
let sessionAccess = access;
let hosted = false;

function showView(next) {
  view = next;
  for (const button of views)
    button.setAttribute("aria-pressed", String(button.dataset.view === view));
  return { view };
}
for (const button of views)
  button.onclick = () => showView(button.dataset.view);

const client = createVoiceClient({
  transport: createLiveKitTransport({
    audio: document.querySelector("#audio"),
    workerIdentity: "worker",
    async getCredentials(signal) {
      const res = await fetch("/join", { method: "POST", headers, signal });
      if (!res.ok) {
        const { message } = await res.json().catch(() => ({}));
        throw new Error(message ?? "Open the full demo link.");
      }
      const session = await res.json();
      signal.throwIfAborted();
      sessionAccess = session.access ?? access;
      hosted = session.hosted === true;
      label.textContent = session.label;
      return session;
    },
  }),
  getScreenContext: () => ({ view }),
  uiActions: new Map([
    [
      "showView",
      (input, signal) => {
        signal.throwIfAborted();
        if (input.view !== "Today" && input.view !== "Tomorrow")
          throw new Error("Unknown board view");
        return showView(input.view);
      },
    ],
  ]),
  async decide(card, decision, signal) {
    const { request, proposal } = card;
    const res = await fetch("/decision", {
      method: "POST",
      headers: {
        authorization: `Bearer ${sessionAccess}`,
        "content-type": "application/json",
      },
      body: JSON.stringify({
        operation: "decide",
        request,
        proposal,
        decision,
      }),
      signal,
    });
    if (!res.ok) throw new Error("Host could not verify the decision");
    const state = await res.json();
    signal.throwIfAborted();
    if (state.status === "done" && typeof state.result?.label === "string") {
      label.textContent = state.result.label;
      decisionResult.textContent = `Board renamed to ${state.result.label}.`;
    } else {
      decisionResult.textContent =
        state.status === "cancelled"
          ? "Rename declined."
          : `Host reports ${state.status}.`;
    }
  },
});

mountConfirmationCard(document.querySelector("#confirmation"), client);
client.subscribe(() => {
  const state = client.getSnapshot();
  const disconnected = state.phase === "disconnected";
  const connecting = state.phase === "connecting";
  const listening = state.phase === "listening";
  connect.hidden = !(disconnected || connecting);
  connect.disabled = connecting;
  disconnect.hidden = disconnected || connecting;
  talk.hidden = disconnected || connecting || !!state.handsFree;
  talk.disabled =
    state.phase === "thinking" || !!state.deciding || !!state.switchingMode;
  talk.setAttribute("aria-pressed", String(listening));
  handsFree.hidden = hosted || disconnected || connecting;
  handsFree.disabled =
    !!state.switchingMode || (!state.handsFree && state.phase !== "ready");
  handsFree.setAttribute("aria-pressed", String(!!state.handsFree));
  const message =
    hosted && state.status === "Turn failed. Try again."
      ? "Voice reply unavailable. Try again, or reconnect if this session has reached its limit."
      : state.status;
  if (status.textContent !== message) status.textContent = message;
  if (user.textContent !== (state.userCaption ?? ""))
    user.textContent = state.userCaption ?? "";
  if (assistant.textContent !== (state.assistantCaption ?? ""))
    assistant.textContent = state.assistantCaption ?? "";
  if (state.phase === "starting" || (state.handsFree && listening))
    decisionResult.textContent = "";
  if (disconnected) keyboardHeld = false;
});

connect.onclick = async () => {
  await client.connect();
  if (!talk.hidden) talk.focus();
};
disconnect.onclick = () => {
  client.disconnect();
  connect.focus();
};
window.addEventListener("pagehide", client.disconnect);
handsFree.onclick = () =>
  void client.setHandsFree(!client.getSnapshot().handsFree);
talk.onpointerdown = (event) => {
  if (event.button !== 0) return;
  talk.setPointerCapture(event.pointerId);
  void client.start();
};
talk.onpointerup =
  talk.onpointercancel =
  talk.onlostpointercapture =
    client.finish;
// A keyboard or assistive-technology click can start and stop a turn without a hold.
talk.onclick = (event) => {
  if (event.detail !== 0) return;
  if (["starting", "listening"].includes(client.getSnapshot().phase))
    void client.finish();
  else void client.start();
};
function release() {
  keyboardHeld = false;
  void client.finish();
}
window.addEventListener("blur", release);
document.addEventListener("visibilitychange", () => {
  if (!document.hidden) return;
  const state = client.getSnapshot();
  if (state.handsFree || state.switchingMode) client.disconnect();
  else release();
});
window.addEventListener("keydown", (event) => {
  if (
    event.code !== "Space" ||
    talk.hidden ||
    talk.disabled ||
    (event.target !== talk && event.target !== document.body)
  )
    return;
  event.preventDefault();
  if (!event.repeat) {
    keyboardHeld = true;
    void client.start();
  }
});
window.addEventListener("keyup", (event) => {
  if (event.code === "Space" && keyboardHeld) {
    event.preventDefault();
    release();
  }
});
