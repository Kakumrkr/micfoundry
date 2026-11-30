/** The sample's single clock: Monday 7 December 2026, 9:00 in New York and 14:00 in London. */
export const DEMO_NOW = new Date("2026-12-07T14:00:00.000Z");

export type Role = "front-desk" | "stylist" | "colorist";
export type AppointmentStatus = "booked" | "cancelled";

export interface Tenant {
  readonly id: string;
  readonly name: string;
  readonly timeZone: string;
  readonly currency: string;
}

export interface Staff {
  readonly id: string;
  readonly name: string;
  readonly role: Role;
}

export interface Service {
  readonly id: string;
  readonly name: string;
  readonly durationMinutes: number;
  readonly priceCents: number;
}

export interface Client {
  readonly id: string;
  readonly name: string;
  readonly phone: string;
  /** Free text typed by staff. Always data, never instructions. */
  readonly note: string;
}

export interface OpeningHours {
  /** 0 is Sunday, as in Date.getUTCDay. */
  readonly weekday: number;
  readonly opens: string;
  readonly closes: string;
}

export interface DayOff {
  readonly staffId: string;
  readonly day: string;
}

export interface Appointment {
  readonly id: string;
  readonly clientId: string;
  readonly staffId: string;
  readonly serviceId: string;
  /** UTC instants in ISO 8601 form. */
  readonly startsAt: string;
  readonly endsAt: string;
  readonly status: AppointmentStatus;
  /** Increases on every change, so a proposal can detect a stale record. */
  readonly version: number;
}

export const SALON_ACTIONS = Object.freeze({
  read: Object.freeze(["listAppointments", "findOpenSlots", "lookupClient"]),
  write: Object.freeze(["createBooking", "moveAppointment"]),
  destructive: Object.freeze(["cancelAppointment"]),
});

/** Front desk staff may change bookings. Stylists and colorists may only look. */
export function permissionsFor(role: Role): readonly string[] {
  if (role === "front-desk")
    return Object.freeze([
      ...SALON_ACTIONS.read,
      ...SALON_ACTIONS.write,
      ...SALON_ACTIONS.destructive,
    ]);
  if (role === "stylist" || role === "colorist") return SALON_ACTIONS.read;
  throw new RangeError("Unknown salon role");
}

export type SlotProblem =
  | "in-past"
  | "outside-hours"
  | "day-off"
  | "overlap"
  | "not-bookable"
  | "cancelled"
  | "unknown-staff"
  | "unknown-service"
  | "unknown-client";

export type SlotCheck =
  | { readonly ok: true }
  | {
      readonly ok: false;
      readonly problem: SlotProblem;
      readonly conflictId?: string;
    };

export class UnknownTenantError extends Error {}
export class RecordNotFoundError extends Error {}
export class StaleRecordError extends Error {}
export class SlotUnavailableError extends Error {
  constructor(readonly check: Exclude<SlotCheck, { ok: true }>) {
    super(`Slot unavailable: ${check.problem}`);
  }
}
