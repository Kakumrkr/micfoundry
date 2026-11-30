import {
  type JsonValue,
  resolveName,
  type UserActionHandler,
} from "@voice-toolkit/action-server";
import { NeedsClarification, type SalonContext } from "./action-context.js";

type Input = Parameters<UserActionHandler["execute"]>[1];

function read(query: (input: Input) => JsonValue): UserActionHandler {
  return {
    execute(_user, input) {
      try {
        return { result: query(input) };
      } catch (error) {
        if (!(error instanceof NeedsClarification)) throw error;
        return { result: { clarify: error.clarify } };
      }
    },
  };
}

export function readActions(salon: SalonContext) {
  const { data, tenantId } = salon;
  return {
    listAppointments: read((input) => {
      const day = salon.dayFor((input.day as string | undefined) ?? "today");
      const staff =
        input.staffName === undefined
          ? undefined
          : salon.named(
              input.staffName as string,
              salon.staff,
              "appointment-staff",
              "staff member",
            );
      const reason = salon.diaryReason(day, staff?.id);
      if (reason) return { rows: [], reason };
      const startsAt =
        input.time === undefined
          ? undefined
          : salon.resolve(input.time as string, day, "appointment time");
      const appointments = data
        .appointments(tenantId, {
          from: salon.resolve("midnight", day, "day start"),
          to: salon.resolve("midnight", salon.nextDay(day), "day end"),
          ...(staff && { staffId: staff.id }),
        })
        .filter(
          (appointment) =>
            salon.localDay(appointment.startsAt) === day &&
            (!startsAt || appointment.startsAt === startsAt),
        );
      const when = salon.spokenDay(day);
      const candidates = appointments.map((appointment) => {
        const row = salon.row(appointment);
        return {
          row,
          choice: {
            id: appointment.id,
            name: `${row.client}, ${row.time} ${when} with ${row.staff}`,
          },
          clientId: appointment.clientId,
        };
      });
      let matches = candidates;
      if (input.clientName !== undefined) {
        const phrase = input.clientName as string;
        const visibleClients = salon.clients.filter(({ id }) =>
          candidates.some(({ clientId }) => clientId === id),
        );
        const match = resolveName(phrase, visibleClients);
        if (match.status === "unmatched") {
          const selected = salon.select(
            "appointments",
            phrase,
            candidates.map(({ choice }) => choice),
          );
          matches =
            selected.status === "resolved"
              ? candidates.filter(
                  ({ choice }) => choice.id === selected.record.id,
                )
              : [];
        } else {
          const clients =
            match.status === "resolved" ? [match.record] : match.choices;
          matches = candidates.filter(({ clientId }) =>
            clients.some(({ id }) => id === clientId),
          );
        }
      }
      const display = matches.slice(0, 20);
      const rows = display.map(({ row }) => row);
      return display.length > 1
        ? {
            rows,
            choices: salon.offer(
              "appointments",
              display.map(({ choice }) => choice),
            ),
          }
        : { rows };
    }),

    findOpenSlots: read((input) => {
      const day = salon.dayFor(input.day as string);
      const service = salon.named(
        input.serviceName as string,
        salon.services,
        "slot-service",
        "service",
      );
      const member =
        input.staffName === undefined
          ? undefined
          : salon.named(
              input.staffName as string,
              salon.bookable,
              "slot-staff",
              "staff member",
            );
      const reason = salon.diaryReason(day, member?.id);
      if (reason) return { slots: [], reason };
      const after =
        input.after === undefined
          ? undefined
          : salon.resolve(input.after as string, day, "earliest time");
      return {
        slots: salon.openSlots(
          day,
          service.id,
          member ? [member] : salon.bookable,
          after,
        ),
      };
    }),

    lookupClient: read(({ name }) => {
      const phrase = name as string;
      const match = resolveName(phrase, salon.clients);
      if (match.status === "ambiguous")
        return { choices: salon.offer("clients", match.choices) };
      const choice =
        match.status === "resolved"
          ? match
          : salon.select("clients", phrase, salon.clients);
      const client =
        choice.status === "resolved" &&
        salon.clients.find(({ id }) => id === choice.record.id);
      return client ? { ...client } : { unmatched: true };
    }),
  };
}
