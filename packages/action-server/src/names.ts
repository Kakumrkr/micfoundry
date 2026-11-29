/** The host supplies only records visible to the signed-in user. */
export type RecordChoice = { readonly id: string; readonly name: string };

export type NameResolution =
  | { status: "unmatched" }
  | { status: "resolved"; record: RecordChoice }
  | { status: "ambiguous"; choices: RecordChoice[] };

function words(text: string) {
  return (
    text
      .normalize("NFC")
      .toLowerCase()
      .match(/[\p{L}\p{M}\p{N}]+/gu) ?? []
  );
}

/** Match consecutive whole name tokens, preserving the host's display order. */
export function resolveName(
  query: string,
  visible: readonly RecordChoice[],
): NameResolution {
  const needle = words(query);
  if (!needle.length) return { status: "unmatched" };
  const choices = visible
    .filter(({ name }) => {
      const tokens = words(name);
      return tokens.some((_, start) =>
        needle.every((word, i) => word === tokens[start + i]),
      );
    })
    .map(({ id, name }) => ({ id, name }));
  const [record] = choices;
  if (!record) return { status: "unmatched" };
  if (choices.length === 1) return { status: "resolved", record };
  return { status: "ambiguous", choices };
}

const ordinals = [
  "first",
  "second",
  "third",
  "fourth",
  "fifth",
  "sixth",
  "seventh",
  "eighth",
  "ninth",
  "tenth",
];

/** offered belongs to this user's current prompt. Recheck visibility before selecting. */
export function selectRecord(
  reply: string,
  offered: readonly RecordChoice[],
  visible: readonly RecordChoice[],
): NameResolution {
  const ordinal = reply
    .trim()
    .toLowerCase()
    .replace(/^the\s+/, "")
    .replace(/\s+one$/, "");
  const index = /^[1-9]\d*$/.test(ordinal)
    ? Number(ordinal) - 1
    : ordinals.indexOf(ordinal);
  const choice = offered[index];
  if (
    !choice ||
    !visible.some(({ id, name }) => id === choice.id && name === choice.name)
  )
    return { status: "unmatched" };
  return { status: "resolved", record: { id: choice.id, name: choice.name } };
}
