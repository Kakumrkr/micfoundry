import type { SQLInputValue } from "node:sqlite";
import { SEED } from "./seed.js";
import { localInstant } from "./time.js";

export const SCHEMA = `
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
CREATE TABLE booking_sequences (
  tenant_id TEXT PRIMARY KEY REFERENCES tenants (id), last_id INTEGER NOT NULL
) STRICT;
CREATE INDEX appointments_by_time ON appointments (tenant_id, starts_at);
`;

export const TABLES = [
  "appointments",
  "booking_sequences",
  "days_off",
  "opening_hours",
  "clients",
  "services",
  "staff",
  "tenants",
];

export function seedSalon(run: (sql: string, ...params: SQLInputValue[]) => void) {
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
    let lastId = 0;
    for (const [id, client, staff, service, day, time, status] of salon
      .appointments) {
      lastId = Math.max(lastId, Number(id.slice(1)));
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
    run("INSERT INTO booking_sequences VALUES (?, ?)", salon.id, lastId);
  }
}
