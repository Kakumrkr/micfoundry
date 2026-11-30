import {
  type ActionClarification,
  type RecordChoice,
  resolveDateTime,
  resolveName,
  selectRecord,
} from "@voice-toolkit/action-server";
import type { Appointment } from "./model.js";
import type { SalonData, SlotRequest } from "./store.js";
import { clockMinutes, localParts } from "./time.js";

const dayMs = 86_400_000;

export class NeedsClarification extends Error {
  readonly clarify: ActionClarification["clarify"];

  constructor(
    question: string,
    choices?: readonly RecordChoice[] | readonly string[],
  ) {
    super(question);
    this.clarify = { question, ...(choices && { choices }) };
  }
}

export type SalonContext = ReturnType<typeof salonContext>;

export function salonContext(data: SalonData, tenantId: string) {
  const { timeZone } = data.tenant(tenantId);
  const staff = data.staff(tenantId);
  const bookable = staff.filter(({ role }) => role !== "front-desk");
  const clients = data.clients(tenantId);
  const services = data.services(tenantId);
  const hours = data.openingHours(tenantId);
  const daysOff = data.daysOff(tenantId);
  const clock = new Intl.DateTimeFormat("en-US", {
    timeZone,
    hour: "numeric",
    minute: "2-digit",
  });
  const weekday = new Intl.DateTimeFormat("en-US", {
    timeZone: "UTC",
    weekday: "long",
  });
  const dateDisplay = new Intl.DateTimeFormat("en-US", {
    timeZone: "UTC",
    weekday: "long",
    month: "short",
    day: "numeric",
  });
  let offered: { topic: string; choices: readonly RecordChoice[] } | undefined;

  function offer(topic: string, choices: readonly RecordChoice[]) {
    offered = { topic, choices };
    return choices;
  }

  function select(
    topic: string,
    phrase: string,
    visible: readonly RecordChoice[],
  ) {
    if (offered?.topic !== topic) return { status: "unmatched" } as const;
    return selectRecord(phrase, offered.choices, visible);
  }

  function resolve(phrase: string, day: string, kind: string) {
    const resolution = resolveDateTime(day, phrase, timeZone, data.now);
    switch (resolution.status) {
      case "resolved":
        return resolution.instant;
      case "invalid-date":
        throw new NeedsClarification("Which day should I use?");
      case "invalid-time":
        throw new NeedsClarification(
          `What ${kind} should I use, including AM or PM?`,
        );
      case "nonexistent":
        throw new NeedsClarification(
          `That ${kind} is skipped when the clocks change. What other time should I use?`,
        );
      case "ambiguous":
        throw new NeedsClarification(
          `That ${kind} occurs twice when the clocks change. Which instant should I use?`,
          resolution.instants,
        );
    }
  }

  const localDay = (instant: string) =>
    localParts(Date.parse(instant), timeZone).day;
  const dayFor = (phrase: string) => localDay(resolve("noon", phrase, "time"));
  const dayAt = (day: string) => Date.parse(`${day}T00:00:00Z`);
  const nextDay = (day: string) =>
    new Date(dayAt(day) + dayMs).toISOString().slice(0, 10);
  const dayName = (day: string) => weekday.format(dayAt(day));
  const time = (instant: string) =>
    clock.format(Date.parse(instant)).replace(":00", "").replace(/\s+/g, " ");

  function spokenDay(day: string) {
    const today = localDay(data.now.toISOString());
    if (day === today) return "today";
    if (day === nextDay(today)) return "tomorrow";
    if (dayAt(day) - dayAt(today) < 7 * dayMs && dayAt(day) > dayAt(today))
      return `on ${dayName(day)}`;
    return `on ${dateDisplay.format(dayAt(day))}`;
  }

  function named<T extends RecordChoice>(
    phrase: string,
    visible: readonly T[],
    topic: string,
    label: string,
  ) {
    const match = resolveName(phrase, visible);
    if (match.status === "ambiguous") {
      offer(topic, match.choices);
      throw new NeedsClarification(
        `Which ${label} do you mean?`,
        match.choices,
      );
    }
    const chosen =
      match.status === "resolved" ? match : select(topic, phrase, visible);
    const record =
      chosen.status === "resolved" &&
      visible.find(({ id }) => id === chosen.record.id);
    if (!record)
      throw new NeedsClarification(
        `I couldn't find that ${label}. Which ${label} do you mean?`,
      );
    return record;
  }

  function row(
    appointment: Pick<
      Appointment,
      "clientId" | "staffId" | "serviceId" | "startsAt"
    > & { id: string | null },
  ) {
    return {
      id: appointment.id,
      time: time(appointment.startsAt),
      client: clients.find(({ id }) => id === appointment.clientId)?.name ?? "",
      staff: staff.find(({ id }) => id === appointment.staffId)?.name ?? "",
      service:
        services.find(({ id }) => id === appointment.serviceId)?.name ?? "",
    };
  }

  function display(
    appointment: Omit<Appointment, "id" | "version"> & { id: string | null },
  ) {
    return {
      ...row(appointment),
      day: dateDisplay.format(dayAt(localDay(appointment.startsAt))),
      startsAt: appointment.startsAt,
      endsAt: appointment.endsAt,
      staffId: appointment.staffId,
      status: appointment.status,
    };
  }

  function openHours(day: string) {
    return hours.find(
      ({ weekday }) => weekday === new Date(dayAt(day)).getUTCDay(),
    );
  }

  function diaryReason(day: string, staffId?: string) {
    if (!openHours(day)) return `The salon is closed on ${dayName(day)}.`;
    const member = staff.find(({ id }) => id === staffId);
    if (
      member &&
      daysOff.some((off) => off.day === day && off.staffId === member.id)
    )
      return `${member.name} is off on ${dayName(day)}.`;
  }

  const checkSlot = (slot: SlotRequest) => data.checkSlot(tenantId, slot);

  function nearbyStart(slot: SlotRequest, day: string) {
    const requested = Date.parse(slot.startsAt);
    const quarterHour = 15 * 60_000;
    const round = Math.round(requested / quarterHour) * quarterHour;
    const nearby = Array.from(
      { length: 9 },
      (_, i) => round + (i - 4) * quarterHour,
    ).sort((a, b) => Math.abs(a - requested) - Math.abs(b - requested));
    for (const instant of nearby) {
      const startsAt = new Date(instant).toISOString();
      if (localDay(startsAt) === day && checkSlot({ ...slot, startsAt }).ok)
        return time(startsAt);
    }
  }

  function slotReason(slot: SlotRequest, { suggestAlternative = false } = {}) {
    const check = checkSlot(slot);
    if (check.ok) return;
    const day = localDay(slot.startsAt);
    if (check.problem === "overlap" && check.conflictId) {
      const conflict = data.appointment(tenantId, check.conflictId);
      if (conflict) {
        const { client, staff, time: conflictTime } = row(conflict);
        const alternative = suggestAlternative && nearbyStart(slot, day);
        return (
          `${staff} already has ${client}'s booking at ${conflictTime}.` +
          (alternative ? ` ${alternative} is available with ${staff}.` : "")
        );
      }
    }
    if (check.problem === "in-past")
      return "That start time has already passed.";
    if (check.problem === "outside-hours" || check.problem === "day-off")
      return (
        diaryReason(day, slot.staffId) ??
        `That visit falls outside opening hours on ${dayName(day)}.`
      );
    return "That slot is unavailable.";
  }

  function openSlots(
    day: string,
    serviceId: string,
    members: typeof bookable,
    after?: string,
  ) {
    const opening = openHours(day);
    const slots: { staff: string; time: string; startsAt: string }[] = [];
    if (!opening) return slots;
    const closes = clockMinutes(opening.closes);
    for (
      let minute = clockMinutes(opening.opens);
      minute < closes;
      minute += 15
    ) {
      const localClock = [Math.floor(minute / 60), minute % 60]
        .map((part) => String(part).padStart(2, "0"))
        .join(":");
      const slot = resolveDateTime(day, localClock, timeZone, data.now);
      if (slot.status !== "resolved" || (after && slot.instant <= after))
        continue;
      for (const member of members) {
        if (
          !checkSlot({ staffId: member.id, serviceId, startsAt: slot.instant })
            .ok
        )
          continue;
        slots.push({
          staff: member.name,
          time: time(slot.instant),
          startsAt: slot.instant,
        });
        if (slots.length === 5) return slots;
      }
    }
    return slots;
  }

  return {
    tenantId,
    data,
    staff,
    bookable,
    clients,
    services,
    offer,
    select,
    named,
    resolve,
    localDay,
    dayFor,
    nextDay,
    spokenDay,
    row,
    display,
    diaryReason,
    checkSlot,
    slotReason,
    openSlots,
  };
}
