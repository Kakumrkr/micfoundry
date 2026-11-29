const dayMs = 86_400_000;
const weekdays = [
  "sunday",
  "monday",
  "tuesday",
  "wednesday",
  "thursday",
  "friday",
  "saturday",
];

type TimeResolution =
  | { status: "resolved"; instant: string }
  | { status: "ambiguous"; instants: string[] }
  | { status: "nonexistent" | "invalid-date" | "invalid-time" };

function calendarDay(phrase: string, today: number) {
  const date = phrase.trim().toLowerCase();
  if (date === "today") return today;
  if (date === "tomorrow") return today + dayMs;
  const weekday = weekdays.indexOf(date.replace(/^next\s+/, ""));
  if (weekday >= 0) {
    const daysAhead = (weekday - new Date(today).getUTCDay() + 7) % 7 || 7;
    return today + daysAhead * dayMs;
  }
  if (!/^[1-9]\d{3}-\d{2}-\d{2}$/.test(date)) return;
  const parsed = Date.parse(`${date}T00:00:00Z`);
  if (
    Number.isFinite(parsed) &&
    new Date(parsed).toISOString().startsWith(date)
  )
    return parsed;
}

function minutesSinceMidnight(phrase: string) {
  const time = phrase.trim().toLowerCase();
  if (time === "noon") return 720;
  if (time === "midnight") return 0;
  const match = /^(\d{1,2})(?::([0-5]\d))?\s*(am|pm)?$/.exec(time);
  if (!match) return;
  const [, hourText, minute, period] = match;
  let hour = Number(hourText);
  if (period) {
    if (hour < 1 || hour > 12) return;
    hour = (hour % 12) + (period === "pm" ? 12 : 0);
  } else if (minute === undefined || hour > 23) return;
  return hour * 60 + Number(minute ?? 0);
}

/** Host supplies the tenant's zone and a reference instant for this turn. */
export function resolveDateTime(
  date: string,
  time: string,
  timeZone: string,
  now: Date,
): TimeResolution {
  if (!timeZone) throw new RangeError("Tenant time zone required");
  const formatter = new Intl.DateTimeFormat("en-US", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hourCycle: "h23",
  });
  // Represent a wall clock's fields on a UTC scale to compare them arithmetically.
  function wallClock(instant: number) {
    const parts = formatter.formatToParts(instant);
    const field = (type: Intl.DateTimeFormatPartTypes) =>
      Number(parts.find((part) => part.type === type)?.value);
    return Date.UTC(
      field("year"),
      field("month") - 1,
      field("day"),
      field("hour"),
      field("minute"),
      field("second"),
    );
  }
  const today = Math.floor(wallClock(now.getTime()) / dayMs) * dayMs;
  const day = calendarDay(date, today);
  if (day === undefined) return { status: "invalid-date" };
  const minutes = minutesSinceMidnight(time);
  if (minutes === undefined) return { status: "invalid-time" };
  const target = day + minutes * 60_000;
  // Probe both sides of a possible clock change, then round-trip each candidate.
  const offsets = new Set(
    [target - dayMs, target, target + dayMs].map((t) => wallClock(t) - t),
  );
  const instants = [...offsets]
    .map((offset) => target - offset)
    .filter((t) => wallClock(t) === target)
    .sort((a, b) => a - b)
    .map((t) => new Date(t).toISOString());
  const [instant] = instants;
  if (!instant) return { status: "nonexistent" };
  return instants.length === 1
    ? { status: "resolved", instant }
    : { status: "ambiguous", instants };
}
