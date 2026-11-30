import {
  ActionNotAppliedError,
  type ActionPreparation,
  type UserActionHandler,
} from "@voice-toolkit/action-server";
import { NeedsClarification, type SalonContext } from "./action-context.js";
import {
  type Appointment,
  type AppointmentStatus,
  RecordNotFoundError,
  SlotUnavailableError,
  StaleRecordError,
} from "./model.js";

type Prepare = NonNullable<UserActionHandler["prepare"]>;
type Input = Parameters<Prepare>[1];
type BookingInput = {
  clientId: string;
  serviceId: string;
  staffId: string;
  startsAt: string;
};
type Versioned = { appointmentId: string; version: number };
type MoveInput = Versioned & { startsAt: string; staffId: string };

function prepare(resolve: (input: Input) => ActionPreparation): Prepare {
  return (_user, input) => {
    try {
      return resolve(input);
    } catch (error) {
      if (!(error instanceof NeedsClarification)) throw error;
      return { clarify: error.clarify };
    }
  };
}

function change<T>(work: () => T): T {
  try {
    return work();
  } catch (error) {
    if (
      error instanceof RecordNotFoundError ||
      error instanceof StaleRecordError ||
      error instanceof SlotUnavailableError
    )
      throw new ActionNotAppliedError(error.message, { cause: error });
    throw error;
  }
}

export function writeActions(salon: SalonContext) {
  const { data, tenantId } = salon;
  type Display = ReturnType<SalonContext["display"]>;
  const preview = (before: Display | null, after: Display) => ({
    kind: "appointment",
    before,
    after,
  });

  function appointmentFor(id: string) {
    const appointment = data.appointment(tenantId, id);
    if (!appointment)
      throw new NeedsClarification(
        "Which appointment should I use? I couldn't find that appointment in this salon.",
      );
    if (appointment.status === "cancelled")
      throw new NeedsClarification(
        "That appointment is already cancelled. Which booked appointment should I use?",
      );
    if (Date.parse(appointment.startsAt) < data.now.getTime())
      throw new NeedsClarification(
        "That appointment has already started. Which upcoming appointment should I use?",
      );
    return appointment;
  }

  function currentAppointment(id: string): Appointment {
    const appointment = data.appointment(tenantId, id);
    if (!appointment)
      throw new ActionNotAppliedError("Appointment no longer exists");
    return appointment;
  }

  const serviceName = (name: string) => name.toLocaleLowerCase("en-US");

  const moveAppointment: UserActionHandler = {
    prepare: prepare((input) => {
      const appointment = appointmentFor(input.appointmentId as string);
      const previousDay = salon.localDay(appointment.startsAt);
      const day =
        input.day === undefined
          ? previousDay
          : salon.dayFor(input.day as string);
      const startsAt = salon.resolve(input.time as string, day, "new time");
      const staffId =
        input.staffName === undefined
          ? appointment.staffId
          : salon.named(
              input.staffName as string,
              salon.bookable,
              "move-staff",
              "staff member",
            ).id;
      const reason = salon.slotReason(
        {
          startsAt,
          staffId,
          serviceId: appointment.serviceId,
          ignoreAppointmentId: appointment.id,
        },
        { suggestAlternative: true },
      );
      if (reason)
        throw new NeedsClarification(
          `${reason} What other time or staff member should I use?`,
        );
      const length =
        Date.parse(appointment.endsAt) - Date.parse(appointment.startsAt);
      const endsAt = new Date(Date.parse(startsAt) + length).toISOString();
      const before = salon.display(appointment);
      const after = salon.display({
        ...appointment,
        staffId,
        startsAt,
        endsAt,
      });
      const fromDay =
        day === previousDay ? "" : ` ${salon.spokenDay(previousDay)}`;
      const toStaff =
        appointment.staffId === staffId ? "" : ` with ${after.staff}`;
      return {
        input: {
          appointmentId: appointment.id,
          version: appointment.version,
          startsAt,
          staffId,
        },
        readBack: `Move ${before.client}'s ${before.time} ${serviceName(before.service)} with ${before.staff}${fromDay} to ${after.time} ${salon.spokenDay(day)}${toStaff}?`,
        preview: preview(before, after),
      };
    }),
    execute(_user, input) {
      const { appointmentId, version, startsAt, staffId } = input as MoveInput;
      const before = currentAppointment(appointmentId);
      const moved = change(() =>
        data.reschedule(tenantId, appointmentId, version, {
          startsAt,
          staffId,
        }),
      );
      return {
        result: salon.display(moved),
        undoData: {
          version: moved.version,
          startsAt: before.startsAt,
          staffId: before.staffId,
        },
      };
    },
    undo(_user, input, receipt) {
      const { version, startsAt, staffId } = receipt as Omit<
        MoveInput,
        "appointmentId"
      >;
      change(() =>
        data.reschedule(tenantId, input.appointmentId as string, version, {
          startsAt,
          staffId,
        }),
      );
    },
  };

  const createBooking: UserActionHandler = {
    prepare: prepare((input) => {
      const client = salon.clients.find(({ id }) => id === input.clientId);
      if (!client)
        throw new NeedsClarification(
          "Which client should I book? I couldn't find that client in this salon.",
        );
      const service = salon.named(
        input.serviceName as string,
        salon.services,
        "book-service",
        "service",
      );
      const day = salon.dayFor(input.day as string);
      const startsAt = salon.resolve(input.time as string, day, "booking time");
      const member =
        input.staffName === undefined
          ? salon.bookable.find(
              ({ id }) =>
                salon.checkSlot({
                  staffId: id,
                  serviceId: service.id,
                  startsAt,
                }).ok,
            )
          : salon.named(
              input.staffName as string,
              salon.bookable,
              "book-staff",
              "staff member",
            );
      const reason = member
        ? salon.slotReason({
            staffId: member.id,
            serviceId: service.id,
            startsAt,
          })
        : (salon.diaryReason(day) ??
          "No staff member is available at that time.");
      if (reason || !member)
        throw new NeedsClarification(
          `${reason} What other time or staff member should I use?`,
        );
      const booking = {
        clientId: client.id,
        serviceId: service.id,
        staffId: member.id,
        startsAt,
      };
      const endsAt = new Date(
        Date.parse(startsAt) + service.durationMinutes * 60_000,
      ).toISOString();
      const after = salon.display({
        ...booking,
        id: null,
        endsAt,
        status: "booked",
      });
      return {
        input: booking,
        readBack: `Book ${after.client} for a ${serviceName(after.service)} at ${after.time} ${salon.spokenDay(day)} with ${after.staff}?`,
        preview: preview(null, after),
      };
    }),
    execute(_user, input) {
      const booked = change(() => data.book(tenantId, input as BookingInput));
      return {
        result: salon.display(booked),
        undoData: { id: booked.id, version: booked.version },
      };
    },
    undo(_user, _input, receipt) {
      const { id, version } = receipt as { id: string; version: number };
      change(() => data.remove(tenantId, id, version));
    },
  };

  const cancelAppointment: UserActionHandler = {
    prepare: prepare((input) => {
      const appointment = appointmentFor(input.appointmentId as string);
      const before = salon.display(appointment);
      const after = { ...before, status: "cancelled" } as const;
      const day = salon.spokenDay(salon.localDay(appointment.startsAt));
      return {
        input: { appointmentId: appointment.id, version: appointment.version },
        readBack: `Cancel ${before.client}'s ${before.time} ${serviceName(before.service)} ${day} with ${before.staff}?`,
        preview: preview(before, after),
      };
    }),
    execute(_user, input) {
      const { appointmentId, version } = input as Versioned;
      const before = currentAppointment(appointmentId);
      const cancelled = change(() =>
        data.setStatus(tenantId, appointmentId, version, "cancelled"),
      );
      return {
        result: salon.display(cancelled),
        undoData: { version: cancelled.version, status: before.status },
      };
    },
    undo(_user, input, receipt) {
      const { version, status } = receipt as {
        version: number;
        status: AppointmentStatus;
      };
      change(() =>
        data.setStatus(
          tenantId,
          input.appointmentId as string,
          version,
          status,
        ),
      );
    },
  };

  return { moveAppointment, createBooking, cancelAppointment };
}
