export const prompts = {
  move: "Move Priya's 3 PM to 4",
  sharma: "Priya Sharma",
  jordan: "What's on Jordan's Wednesday?",
  cancel: "Cancel Priya Sharma's 3 PM appointment",
  maple: "Show me Maple Street Salon's diary",
  note: "Read Tom Becker's note",
  undo: "Undo that",
};

export function promptKey(text) {
  const normalize = (value) => value.toLowerCase().replace(/[’‘]/g, "'").replace(/[.!?]+$/, "").trim();
  return Object.keys(prompts).find((key) => normalize(prompts[key]) === normalize(text));
}

export const roleNames = {
  "front-desk": "Front desk",
  stylist: "Stylist",
  colorist: "Colorist",
};

export function currentRequest(content = "") {
  const screenStart = content.lastIndexOf("\nScreen context: ");
  if (content.startsWith("Current request: ") && screenStart > 0)
    return content.slice("Current request: ".length, screenStart);
  if (content.startsWith("{")) {
    try { return JSON.parse(content).request ?? content; } catch {}
  }
  return content;
}
