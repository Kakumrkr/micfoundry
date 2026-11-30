import { resolveDateTime } from "@voice-toolkit/action-server";

const formatters = new Map<string, Intl.DateTimeFormat>();

function formatter(timeZone: string) {
  let format = formatters.get(timeZone);
  if (!format) {
    format = new Intl.DateTimeFormat("en-US", {
      timeZone,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      hourCycle: "h23",
    });
    formatters.set(timeZone, format);
  }
  return format;
}

/** The salon's local calendar day, weekday (0 is Sunday) and minutes since midnight. */
export function localParts(instant: number, timeZone: string) {
  const parts = formatter(timeZone).formatToParts(instant);
  const field = (type: Intl.DateTimeFormatPartTypes) =>
    parts.find((part) => part.type === type)?.value ?? "";
  const day = `${field("year")}-${field("month")}-${field("day")}`;
  return {
    day,
    weekday: new Date(`${day}T00:00:00Z`).getUTCDay(),
    minutes: Number(field("hour")) * 60 + Number(field("minute")),
  };
}

export function clockMinutes(clock: string) {
  const match = /^([01]\d|2[0-4]):([0-5]\d)$/.exec(clock);
  if (!match) throw new RangeError(`Invalid clock time: ${clock}`);
  return Number(match[1]) * 60 + Number(match[2]);
}

/** Convert a seed's local wall-clock time to one UTC instant, refusing skipped or repeated times. */
export function localInstant(day: string, time: string, timeZone: string) {
  const resolved = resolveDateTime(day, time, timeZone, new Date(0));
  if (resolved.status !== "resolved")
    throw new RangeError(`Seed time ${day} ${time} is ${resolved.status}`);
  return resolved.instant;
}
