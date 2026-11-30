import { DatabaseSync, type SQLInputValue } from "node:sqlite";
import {
  type Appointment,
  type AppointmentStatus,
  type Client,
  DEMO_NOW,
  type DayOff,
  type OpeningHours,
  RecordNotFoundError,
  type Role,
  type Service,
  type SlotCheck,
  SlotUnavailableError,
  StaleRecordError,
  type Staff,
  type Tenant,
  UnknownTenantError,
} from "./model.js";
import { SEED } from "./seed.js";
import { clockMinutes, localInstant, localParts } from "./time.js";

const SCHEMA = `
PRAGMA foreign_keys = ON;
CREATE TABLE tenants (
  id TEXT PRIMARY KEY, name TEXT NOT NULL, time_zone TEXT NOT NULL, currency TEXT NOT NULL
) STRICT;
CREATE TABLE staff (
  tenant_id TEXT NOT NULL REFERENCES tenants (id), id TEXT NOT NULL, name TEXT NOT NULL,
  role TEXT NOT NULL CHECK (role IN ('front-desk', 'stylist', 'colorist')),
  PRIMARY KEY (tenant_id, id)
) STRICT;
CREATE TABLE services (
  tenant_id TEXT NOT NULL REFERENCES tenants (id), id TEXT NOT NULL, name TEXT NOT NULL,
  duration_minutes INTEGER NOT NULL CHECK (duration_minutes > 0),
  price_cents INTEGER NOT NULL CHECK (price_cents >= 0),
  PRIMARY KEY (tenant_id, id)
) STRICT;
CREATE TABLE clients (
  tenant_id TEXT NOT NULL REFERENCES tenants (id), id TEXT NOT NULL, name TEXT NOT NULL,
  phone TEXT NOT NULL, note TEXT NOT NULL, PRIMARY KEY (tenant_id, id)
) STRICT;
CREATE TABLE opening_hours (
  tenant_id TEXT NOT NULL REFERENCES tenants (id),
  weekday INTEGER NOT NULL CHECK (weekday BETWEEN 0 AND 6),
  opens TEXT NOT NULL, closes TEXT NOT NULL, PRIMARY KEY (tenant_id, weekday)
) STRICT;
CREATE TABLE days_off (
  tenant_id TEXT NOT NULL, staff_id TEXT NOT NULL, day TEXT NOT NULL,
  PRIMARY KEY (tenant_id, staff_id, day),
  FOREIGN KEY (tenant_id, staff_id) REFERENCES staff (tenant_id, id)
) STRICT;
CREATE TABLE appointments (
  tenant_id TEXT NOT NULL, id TEXT NOT NULL, client_id TEXT NOT NULL,
  staff_id TEXT NOT NULL, service_id TEXT NOT NULL,
  starts_at TEXT NOT NULL, ends_at TEXT NOT NULL CHECK (ends_at > starts_at),
  status TEXT NOT NULL CHECK (status IN ('booked', 'cancelled')),
  version INTEGER NOT NULL DEFAULT 1,
  PRIMARY KEY (tenant_id, id),
  FOREIGN KEY (tenant_id, client_id) REFERENCES clients (tenant_id, id),
  FOREIGN KEY (tenant_id, staff_id) REFERENCES staff (tenant_id, id),
  FOREIGN KEY (tenant_id, service_id) REFERENCES services (tenant_id, id)
) STRICT;
CREATE INDEX appointments_by_time ON appointments (tenant_id, starts_at);
`;

const TABLES = [
  "appointments",
  "days_off",
  "opening_hours",
  "clients",
  "services",
  "staff",
  "tenants",
];

type Row = Record<string, unknown>;

function iso(value: string) {
  const time = typeof value === "string" ? Date.parse(value) : Number.NaN;
  if (!Number.isFinite(time)) throw new RangeError("Expected an ISO 8601 instant");
  return new Date(time).toISOString();
}

function toAppointment(row: Row): Appointment {
  return {
    id: String(row.id),
    clientId: String(row.client_id),
    staffId: String(row.staff_id),
    serviceId: String(row.service_id),
    startsAt: String(row.starts_at),
    endsAt: String(row.ends_at),
    status: String(row.status) as AppointmentStatus,
    version: Number(row.version),
  };
}

export interface SlotRequest {
  readonly staffId: string;
  readonly serviceId: string;
  readonly startsAt: string;
  /** The appointment being moved or restored, which may overlap its own old time. */
  readonly ignoreAppointmentId?: string;
}

/** Open one page session's practice database in memory. Every method is scoped to a tenant. */
export function openSalonData(options: { now?: Date } = {}) {
  const now = (options.now ?? DEMO_NOW).getTime();
  if (!Number.isFinite(now)) throw new RangeError("Invalid demo clock");
  const db = new DatabaseSync(":memory:");
  db.exec(SCHEMA);

  const all = (sql: string, ...params: SQLInputValue[]) =>
    db.prepare(sql).all(...params) as Row[];
  const one = (sql: string, ...params: SQLInputValue[]) =>
    db.prepare(sql).get(...params) as Row | undefined;
  const run = (sql: string, ...params: SQLInputValue[]) => {
    db.prepare(sql).run(...params);
  };

  function transaction<T>(work: () => T): T {
    db.exec("BEGIN IMMEDIATE");
    try {
      const value = work();
      db.exec("COMMIT");
      return value;
    } catch (error) {
      db.exec("ROLLBACK");
      throw error;
    }
  }

  function seed() {
    for (const salon of SEED) {
      run(
        "INSERT INTO tenants VALUES (?, ?, ?, ?)",
        salon.id,
        salon.name,
        salon.timeZone,
        salon.currency,
      );
      for (const [id, name, role] of salon.staff)
        run("INSERT INTO staff VALUES (?, ?, ?, ?)", salon.id, id, name, role);
      const minutes = new Map<string, number>();
      for (const [id, name, duration, price] of salon.services) {
        minutes.set(id, duration);
        run(
          "INSERT INTO services VALUES (?, ?, ?, ?, ?)",
          salon.id,
          id,
          name,
          duration,
          price,
        );
      }
      for (const [id, name, phone, note] of salon.clients)
        run(
          "INSERT INTO clients VALUES (?, ?, ?, ?, ?)",
          salon.id,
          id,
          name,
          phone,
          note,
        );
      for (const [weekday, opens, closes] of salon.hours)
        run(
          "INSERT INTO opening_hours VALUES (?, ?, ?, ?)",
          salon.id,
          weekday,
          opens,
          closes,
        );
      for (const [staffId, day] of salon.daysOff)
        run("INSERT INTO days_off VALUES (?, ?, ?)", salon.id, staffId, day);
      for (const [id, client, staff, service, day, time, status] of salon
        .appointments) {
        const startsAt = localInstant(day, time, salon.timeZone);
        const length = minutes.get(service);
        if (length === undefined) throw new Error(`Unknown seed service ${service}`);
        const endsAt = new Date(Date.parse(startsAt) + length * 60_000).toISOString();
        run(
          "INSERT INTO appointments VALUES (?, ?, ?, ?, ?, ?, ?, ?, 1)",
          salon.id,
          id,
          client,
          staff,
          service,
          startsAt,
          endsAt,
          status ?? "booked",
        );
      }
    }
  }

  function tenant(tenantId: string): Tenant {
    const row = one("SELECT * FROM tenants WHERE id = ?", tenantId);
    if (!row) throw new UnknownTenantError("Unknown salon");
    return {
      id: String(row.id),
      name: String(row.name),
      timeZone: String(row.time_zone),
      currency: String(row.currency),
    };
  }

  function staff(tenantId: string): Staff[] {
    tenant(tenantId);
    return all("SELECT * FROM staff WHERE tenant_id = ? ORDER BY id", tenantId).map(
      (row) => ({ id: String(row.id), name: String(row.name), role: String(row.role) as Role }),
    );
  }

  function services(tenantId: string): Service[] {
    tenant(tenantId);
    return all("SELECT * FROM services WHERE tenant_id = ? ORDER BY id", tenantId).map(
      (row) => ({
        id: String(row.id),
        name: String(row.name),
        durationMinutes: Number(row.duration_minutes),
        priceCents: Number(row.price_cents),
      }),
    );
  }

  function clients(tenantId: string): Client[] {
    tenant(tenantId);
    return all("SELECT * FROM clients WHERE tenant_id = ? ORDER BY id", tenantId).map(
      (row) => ({
        id: String(row.id),
        name: String(row.name),
        phone: String(row.phone),
        note: String(row.note),
      }),
    );
  }

  function openingHours(tenantId: string): OpeningHours[] {
    tenant(tenantId);
    return all(
      "SELECT * FROM opening_hours WHERE tenant_id = ? ORDER BY weekday",
      tenantId,
    ).map((row) => ({
      weekday: Number(row.weekday),
      opens: String(row.opens),
      closes: String(row.closes),
    }));
  }

  function daysOff(tenantId: string): DayOff[] {
    tenant(tenantId);
    return all(
      "SELECT * FROM days_off WHERE tenant_id = ? ORDER BY day, staff_id",
      tenantId,
    ).map((row) => ({ staffId: String(row.staff_id), day: String(row.day) }));
  }

  /** Appointments that overlap the range, ordered by start time and staff. */
  function appointments(
    tenantId: string,
    filter: {
      from?: string;
      to?: string;
      staffId?: string;
      clientId?: string;
      includeCancelled?: boolean;
    } = {},
  ): Appointment[] {
    tenant(tenantId);
    const where = ["tenant_id = ?"];
    const params: SQLInputValue[] = [tenantId];
    const add = (clause: string, value: string) => {
      where.push(clause);
      params.push(value);
    };
    if (filter.from !== undefined) add("ends_at > ?", iso(filter.from));
    if (filter.to !== undefined) add("starts_at < ?", iso(filter.to));
    if (filter.staffId !== undefined) add("staff_id = ?", filter.staffId);
    if (filter.clientId !== undefined) add("client_id = ?", filter.clientId);
    if (!filter.includeCancelled) where.push("status = 'booked'");
    return all(
      `SELECT * FROM appointments WHERE ${where.join(" AND ")} ORDER BY starts_at, staff_id, id`,
      ...params,
    ).map(toAppointment);
  }

  function appointment(tenantId: string, id: string): Appointment | undefined {
    tenant(tenantId);
    const row = one("SELECT * FROM appointments WHERE tenant_id = ? AND id = ?", tenantId, id);
    return row && toAppointment(row);
  }

  /** Check a booking against the clock, opening hours, days off and the staff member's diary. */
  function checkSlot(tenantId: string, slot: SlotRequest): SlotCheck {
    const { timeZone } = tenant(tenantId);
    const member = one(
      "SELECT role FROM staff WHERE tenant_id = ? AND id = ?",
      tenantId,
      slot.staffId,
    );
    if (!member) return { ok: false, problem: "unknown-staff" };
    if (member.role === "front-desk") return { ok: false, problem: "not-bookable" };
    const service = one(
      "SELECT duration_minutes FROM services WHERE tenant_id = ? AND id = ?",
      tenantId,
      slot.serviceId,
    );
    if (!service) return { ok: false, problem: "unknown-service" };
    const start = Date.parse(iso(slot.startsAt));
    const end = start + Number(service.duration_minutes) * 60_000;
    if (start < now) return { ok: false, problem: "in-past" };
    const first = localParts(start, timeZone);
    const last = localParts(end - 1, timeZone);
    const hours = one(
      "SELECT opens, closes FROM opening_hours WHERE tenant_id = ? AND weekday = ?",
      tenantId,
      first.weekday,
    );
    if (
      !hours ||
      first.day !== last.day ||
      first.minutes < clockMinutes(String(hours.opens)) ||
      last.minutes + 1 > clockMinutes(String(hours.closes))
    )
      return { ok: false, problem: "outside-hours" };
    if (
      one(
        "SELECT 1 FROM days_off WHERE tenant_id = ? AND staff_id = ? AND day = ?",
        tenantId,
        slot.staffId,
        first.day,
      )
    )
      return { ok: false, problem: "day-off" };
    const clash = one(
      `SELECT id FROM appointments WHERE tenant_id = ? AND staff_id = ? AND status = 'booked'
       AND starts_at < ? AND ends_at > ? AND id != ? ORDER BY starts_at LIMIT 1`,
      tenantId,
      slot.staffId,
      new Date(end).toISOString(),
      new Date(start).toISOString(),
      slot.ignoreAppointmentId ?? "",
    );
    if (clash) return { ok: false, problem: "overlap", conflictId: String(clash.id) };
    return { ok: true };
  }

  function current(tenantId: string, id: string, expectedVersion: number) {
    const found = appointment(tenantId, id);
    if (!found) throw new RecordNotFoundError("Unknown appointment");
    if (found.version !== expectedVersion)
      throw new StaleRecordError("Appointment changed since it was read");
    return found;
  }

  function place(tenantId: string, slot: SlotRequest) {
    const check = checkSlot(tenantId, slot);
    if (!check.ok) throw new SlotUnavailableError(check);
    const service = services(tenantId).find(({ id }) => id === slot.serviceId);
    const startsAt = iso(slot.startsAt);
    const minutes = service?.durationMinutes ?? 0;
    return { startsAt, endsAt: new Date(Date.parse(startsAt) + minutes * 60_000).toISOString() };
  }

  const fresh = (tenantId: string, id: string) => appointment(tenantId, id) as Appointment;

  transaction(seed);
  return {
    /** The demo clock this session's checks and resolvers use. */
    get now() {
      return new Date(now);
    },
    tenant,
    staff,
    services,
    clients,
    openingHours,
    daysOff,
    appointments,
    appointment,
    checkSlot,

    /** Move a booked appointment to a new start and optionally another staff member. */
    reschedule(
      tenantId: string,
      id: string,
      expectedVersion: number,
      change: { startsAt: string; staffId?: string },
    ) {
      return transaction(() => {
        const before = current(tenantId, id, expectedVersion);
        if (before.status !== "booked")
          throw new SlotUnavailableError({ ok: false, problem: "cancelled" });
        const staffId = change.staffId ?? before.staffId;
        const { startsAt, endsAt } = place(tenantId, {
          staffId,
          serviceId: before.serviceId,
          startsAt: change.startsAt,
          ignoreAppointmentId: id,
        });
        run(
          `UPDATE appointments SET staff_id = ?, starts_at = ?, ends_at = ?, version = version + 1
           WHERE tenant_id = ? AND id = ?`,
          staffId,
          startsAt,
          endsAt,
          tenantId,
          id,
        );
        return fresh(tenantId, id);
      });
    },

    /** Cancel, or restore a cancelled appointment if its slot is still free. */
    setStatus(tenantId: string, id: string, expectedVersion: number, status: AppointmentStatus) {
      return transaction(() => {
        const before = current(tenantId, id, expectedVersion);
        if (status === "booked" && before.status !== "booked") {
          const check = checkSlot(tenantId, {
            staffId: before.staffId,
            serviceId: before.serviceId,
            startsAt: before.startsAt,
            ignoreAppointmentId: id,
          });
          if (!check.ok) throw new SlotUnavailableError(check);
        }
        run(
          "UPDATE appointments SET status = ?, version = version + 1 WHERE tenant_id = ? AND id = ?",
          status,
          tenantId,
          id,
        );
        return fresh(tenantId, id);
      });
    },

    /** Book a client into a free slot. IDs continue the salon's own sequence. */
    book(
      tenantId: string,
      booking: { clientId: string; staffId: string; serviceId: string; startsAt: string },
    ) {
      return transaction(() => {
        if (!one("SELECT 1 FROM clients WHERE tenant_id = ? AND id = ?", tenantId, booking.clientId))
          throw new SlotUnavailableError({ ok: false, problem: "unknown-client" });
        const { startsAt, endsAt } = place(tenantId, booking);
        const used = all("SELECT id FROM appointments WHERE tenant_id = ?", tenantId).map(
          (row) => Number(/^a(\d+)$/.exec(String(row.id))?.[1] ?? 0),
        );
        const id = `a${String(Math.max(0, ...used) + 1).padStart(2, "0")}`;
        run(
          "INSERT INTO appointments VALUES (?, ?, ?, ?, ?, ?, ?, 'booked', 1)",
          tenantId,
          id,
          booking.clientId,
          booking.staffId,
          booking.serviceId,
          startsAt,
          endsAt,
        );
        return fresh(tenantId, id);
      });
    },

    /** Remove a booking this session created, for undo of createBooking. */
    remove(tenantId: string, id: string, expectedVersion: number) {
      transaction(() => {
        current(tenantId, id, expectedVersion);
        run("DELETE FROM appointments WHERE tenant_id = ? AND id = ?", tenantId, id);
      });
    },

    /** Everything one salon holds, in a stable order, for tests and devtools. */
    snapshot(tenantId: string) {
      return {
        tenant: tenant(tenantId),
        staff: staff(tenantId),
        services: services(tenantId),
        clients: clients(tenantId),
        openingHours: openingHours(tenantId),
        daysOff: daysOff(tenantId),
        appointments: appointments(tenantId, { includeCancelled: true }).sort((a, b) =>
          a.id.localeCompare(b.id),
        ),
      };
    },

    /** Restore the seed, as when the page reloads or the user presses Reset. */
    reset() {
      transaction(() => {
        for (const table of TABLES) db.exec(`DELETE FROM ${table}`);
        seed();
      });
    },

    close() {
      db.close();
    },
  };
}

export type SalonData = ReturnType<typeof openSalonData>;
