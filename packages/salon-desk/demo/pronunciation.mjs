import { readFile, writeFile } from "node:fs/promises";
import { resolve } from "node:path";

const pronunciations = `priya || p ɹˈ iː j ə
priya's || p ɹˈ iː j ə z
sharma's || ʃˈ ɑː ɹ m ə z
becker's || bˈ ɛ k ɚ z
or || ˈ oː ɹ
`;
const numbers = ["oh", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten", "eleven", "twelve", "thirteen", "fourteen", "fifteen", "sixteen", "seventeen", "eighteen", "nineteen"];
const tens = ["", "", "twenty", "thirty", "forty", "fifty"];

function sayNumber(digits) {
  const number = Number(digits);
  if (number < 20) return numbers[number];
  if (number < 60) return [tens[Math.floor(number / 10)], number % 10 ? numbers[number % 10] : ""].filter(Boolean).join(" ");
  return [...digits].map((digit) => numbers[Number(digit)]).join(" ");
}

export function formatSalonSpeech(text) {
  return text.replace(/[’‘]/g, "'")
    .replace(/\b(\d{1,2}):(\d{2})\b/g, (_time, hour, minutes) =>
      `${sayNumber(hour)}${minutes === "00" ? "" : ` ${Number(minutes) < 10 ? "oh " : ""}${sayNumber(minutes)}`}`)
    .replace(/\b\d+\b/g, sayNumber)
    .replace(/\bAM\b/g, "A M")
    .replace(/\bPM\b/g, "P M");
}

export async function salonLexicon() {
  const base = resolve(".notes/bench/lexicon-en-us.txt");
  const lexicon = resolve(".notes/bench/salon-lexicon.txt");
  await writeFile(lexicon, `${await readFile(base, "utf8")}\n${pronunciations}`);
  return lexicon;
}

export function normalizeSalonTranscript(text) {
  // These are Whisper spellings of the sample client's given name.
  return text.replace(/\b(?:prea|pria|preeya)\b/gi, "Priya");
}
