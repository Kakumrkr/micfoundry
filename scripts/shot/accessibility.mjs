export function inspectPage() {
  const invalid = [];
  function rendered(element) {
    return element.getClientRects().length > 0 && !element.closest("[hidden]") &&
      getComputedStyle(element).visibility === "visible";
  }
  function color(value) {
    return value.match(/[\d.]+/g)?.map(Number) ?? [0, 0, 0, 0];
  }
  function composite(top, underneath) {
    const alpha = top[3] ?? 1;
    return top.slice(0, 3).map((value, index) => value * alpha + underneath[index] * (1 - alpha));
  }
  function background(element) {
    if (!element) return [255, 255, 255];
    const layer = color(getComputedStyle(element).backgroundColor);
    return (layer[3] ?? 1) === 1 ? layer : composite(layer, background(element.parentElement));
  }
  function luminance(channels) {
    return channels.slice(0, 3).map((channel) => channel / 255).reduce((sum, value, index) =>
      sum + (value <= .04045 ? value / 12.92 : ((value + .055) / 1.055) ** 2.4) * [.2126, .7152, .0722][index], 0);
  }
  function contrast(a, b) {
    const [bright, dark] = [luminance(a), luminance(b)].sort((x, y) => y - x);
    return (bright + .05) / (dark + .05);
  }

  const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  const modal = document.querySelector("dialog[open]");
  while (walker.nextNode()) {
    const node = walker.currentNode;
    const element = node.parentElement;
    if (element.closest("script, style, :disabled, [aria-hidden=true]") ||
        !rendered(element) || !node.textContent.trim() || (modal && !modal.contains(element))) continue;
    const style = getComputedStyle(element);
    const large = parseFloat(style.fontSize) >= (Number(style.fontWeight) >= 700 ? 18.67 : 24);
    const backdrop = background(element);
    const ratio = contrast(composite(color(style.color), backdrop), backdrop);
    if (ratio < (large ? 3 : 4.5)) invalid.push(`${node.textContent.trim()}: ${ratio.toFixed(2)}:1`);
  }
  for (const input of document.querySelectorAll("input[placeholder]:not(:disabled)")) {
    if (!rendered(input) || (modal && !modal.contains(input))) continue;
    const backdrop = background(input);
    const ratio = contrast(composite(color(getComputedStyle(input, "::placeholder").color), backdrop), backdrop);
    if (ratio < 4.5) invalid.push(`${input.placeholder}: ${ratio.toFixed(2)}:1`);
  }
  if (document.documentElement.scrollWidth > innerWidth)
    invalid.push(`Document width ${document.documentElement.scrollWidth} exceeds viewport ${innerWidth}`);
  return invalid;
}

export function reducedMotionIssues() {
  return document.getAnimations().filter((animation) => animation.playState === "running")
    .map((animation) => animation.animationName ?? animation.effect?.target?.id);
}
