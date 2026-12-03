export const staticFiles = new Map([
  ["/", ["./index.html", "text/html"]],
  ["/salon/desk.css", ["./desk.css", "text/css"]],
  ["/salon/assistant.css", ["./assistant.css", "text/css"]],
  ["/salon/mark.svg", ["./mark.svg", "image/svg+xml"]],
  ["/livekit.js", ["../../browser-sdk/node_modules/livekit-client/dist/livekit-client.umd.js", "text/javascript"]],
  ["/livekit-global.js", ["../../browser-sdk/demo/livekit-global.js", "text/javascript"]],
  ["/favicon.ico", ["./mark.svg", "image/svg+xml"]],
]);
for (const name of ["app", "calendar", "assistant", "audio", "prompts", "replay-page", "hosted-ui"])
  staticFiles.set(`/salon/${name}.js`, [`./${name}.js`, "text/javascript"]);
for (const name of ["index", "client", "connection", "confirmation-card", "devtools", "livekit", "protocol", "replay"])
  staticFiles.set(`/sdk/${name}.js`, [`../../browser-sdk/dist/${name}.js`, "text/javascript"]);
for (const name of ["which-priya", "move", "jordan", "role", "tenant", "note"])
  staticFiles.set(`/salon/clips/${name}.wav`, [`./clips/${name}.wav`, "audio/wav"]);
