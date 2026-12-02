const abbreviations = /^(?:mr|mrs|ms|dr|prof|sr|jr|st|mt|vs|etc|fig|no|dept|est|approx|inc|ltd|corp|co|sen|rep|gov|gen|ave|blvd|rd|jan|feb|mar|apr|jun|jul|aug|sep|sept|oct|nov|dec|mon|tue|wed|thu|fri|sat|sun)\.$/i;

/** Keep a lookahead so a delta ending in `12.` can't split the number. */
export function speechClauses(emit: (clause: string) => void) {
  let pending = "";
  let released = false;
  let hasDeltas = false;
  return {
    add(delta: string | null) {
      if (delta === null) {
        if (released) throw new Error("Model followed spoken text with a tool call");
        pending = "";
        hasDeltas = false;
        return;
      }
      hasDeltas = true;
      pending += delta;
      let start = 0;
      for (const match of pending.matchAll(/[.!?,;:—][”’"')\]]*(?=\s)/gu)) {
        const end = match.index + match[0].length;
        const clause = pending.slice(start, end).trim();
        const words = clause.match(/[^\s]*[\p{L}\p{N}][^\s]*/gu) ?? [];
        if (words.length < 3 || (released && !/^[.!?]/.test(match[0]))) continue;
        if (match[0][0] === ".") {
          const word = clause.match(/[\p{L}.]+\.(?=[”’"')\]]*$)/u)?.[0] ?? "";
          if (abbreviations.test(word) || /^[\p{L}]+(?:\.[\p{L}]+)+\.$|^[\p{L}]\.$/u.test(word)) continue;
        }
        start = end;
        released = true;
        emit(clause);
      }
      pending = pending.slice(start);
    },
    finish(answer: string) {
      const text = (hasDeltas ? pending : answer).trim();
      if (text) emit(text);
    },
  };
}
