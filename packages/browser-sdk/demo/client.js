const { Room, RoomEvent, createLocalAudioTrack } = globalThis.LivekitClient;
const connect = document.querySelector("#connect");
const talk = document.querySelector("#talk");
const status = document.querySelector("#status");
const access = location.hash.slice(1);
history.replaceState(null, "", "/");
const room = new Room();
let mic;
let held = false;
let starting = false;
let recording = false;
let timer;
const pending = new Map();
room.on(RoomEvent.DataReceived, (bytes, peer, _, topic) => {
  if (peer?.identity !== "worker" || topic !== "ptt") return;
  const [id, ...words] = new TextDecoder().decode(bytes).split(" ");
  pending.get(id)?.(words.join(" "));
});
async function rpc(command) {
  const id = crypto.randomUUID();
  let timeout;
  try {
    return await new Promise((resolve, reject) => {
      pending.set(id, resolve);
      timeout = setTimeout(
        () => reject(new Error("Voice worker timed out.")),
        command === "finish" ? 90000 : 5000,
      );
      room.localParticipant
        .publishData(new TextEncoder().encode(`${id} ${command}`), {
          reliable: true,
          destinationIdentities: ["worker"],
          topic: "ptt",
        })
        .catch(reject);
    });
  } finally {
    clearTimeout(timeout);
    pending.delete(id);
  }
}
room.on(RoomEvent.TrackSubscribed, (track, _, peer) => {
  if (peer.identity === "worker" && track.kind === "audio")
    document.body.append(track.attach());
});
room.on(RoomEvent.TrackUnsubscribed, (track) => {
  for (const element of track.detach()) element.remove();
});
room.on(RoomEvent.Disconnected, () => {
  clearTimeout(timer);
  held = false;
  recording = false;
  starting = false;
  for (const settle of pending.values()) settle("Disconnected");
  talk.setAttribute("aria-pressed", "false");
  mic?.stop();
  talk.hidden = true;
  connect.hidden = false;
  connect.disabled = false;
  status.textContent = "Disconnected. Connect to try again.";
});
connect.onclick = async () => {
  connect.disabled = true;
  status.textContent = "Connecting…";
  try {
    const res = await fetch("/join", {
      method: "POST",
      headers: { authorization: `Bearer ${access}` },
    });
    if (!res.ok) throw new Error("Open the full link printed by the launcher.");
    const { url, token } = await res.json();
    await room.startAudio();
    await room.connect(url, token);
    mic = await createLocalAudioTrack();
    mic.mediaStreamTrack.enabled = false;
    await room.localParticipant.publishTrack(mic);
    for (let i = 0; (await rpc("ready")) !== "ready"; i++) {
      if (i === 50) throw new Error("Microphone subscription timed out.");
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
    connect.hidden = true;
    talk.hidden = false;
    talk.disabled = false;
    talk.focus();
    status.textContent = "Ready";
  } catch (error) {
    mic?.stop();
    await room.disconnect();
    connect.disabled = false;
    status.textContent = error.message;
  }
};
async function finish() {
  held = false;
  if (!recording) return;
  recording = false;
  clearTimeout(timer);
  mic.mediaStreamTrack.enabled = false;
  talk.setAttribute("aria-pressed", "false");
  talk.disabled = true;
  status.textContent = "Waiting for reply…";
  try {
    status.textContent = await rpc("finish");
  } catch {
    status.textContent = "Turn failed. Hold to try again.";
  } finally {
    talk.disabled = false;
  }
}
async function start() {
  if (talk.hidden || talk.disabled || held || starting || recording) return;
  held = true;
  starting = true;
  try {
    if ((await rpc("start")) !== "recording") throw new Error("Worker busy");
    recording = true;
    if (!held) {
      await finish();
      return;
    }
    mic.mediaStreamTrack.enabled = true;
    status.textContent = "Listening…";
    talk.setAttribute("aria-pressed", "true");
    timer = setTimeout(finish, 30000);
  } catch {
    held = false;
    status.textContent = "Could not start. Try again.";
  } finally {
    starting = false;
  }
}
talk.onpointerdown = (event) => {
  if (event.button !== 0) return;
  talk.setPointerCapture(event.pointerId);
  void start();
};
talk.onpointerup = talk.onpointercancel = talk.onlostpointercapture = finish;
window.addEventListener("blur", finish);
document.addEventListener("visibilitychange", () => {
  if (document.hidden) void finish();
});
window.onkeydown = (event) => {
  if (event.code === "Space" && !talk.hidden) {
    event.preventDefault();
    if (!event.repeat) void start();
  }
};
window.onkeyup = (event) => {
  if (event.code === "Space") void finish();
};
