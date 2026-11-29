import assert from "node:assert/strict";
import { test } from "node:test";
import {
  resolveDateTime,
  resolveName,
  selectRecord,
} from "@voice-toolkit/action-server";

const patel = { id: "7", name: "Priya Patel" };
const shah = { id: "2", name: "Priya Shah" };
const visible = [patel, shah, { id: "1", name: "José Li" }];
const unmatched = { status: "unmatched" };

test("name lookup uses whole words and returns only display fields", () => {
  assert.deepEqual(
    resolveName("  PRIYA   patel ", [{ ...patel, note: "private" }]),
    { status: "resolved", record: patel },
  );
  assert.deepEqual(resolveName("Jose\u0301", visible), {
    status: "resolved",
    record: visible[2],
  });
  for (const query of ["", "   ", "Pri", "Patel Shah", "Meera", ".*"])
    assert.deepEqual(resolveName(query, visible), unmatched);
});

test("two matches require a choice from the original prompt, even after reordering", () => {
  const result = resolveName("priya", visible);
  assert.deepEqual(result, { status: "ambiguous", choices: [patel, shah] });
  for (const reply of ["the second one", "2"])
    assert.deepEqual(selectRecord(reply, result.choices, [shah, patel]), {
      status: "resolved",
      record: shah,
    });
  for (const reply of ["", "yes", "0", "third", "2 things"])
    assert.deepEqual(selectRecord(reply, result.choices, visible), unmatched);
  assert.deepEqual(selectRecord("second", result.choices, [patel]), unmatched);
  assert.deepEqual(
    selectRecord("second", result.choices, [{ ...shah, name: "Priya Roy" }]),
    unmatched,
  );
  assert.deepEqual(
    resolveName("Priya", [shah, { ...shah, id: "3" }]).status,
    "ambiguous",
  );
});

// Same instant, Sunday in Chicago and Monday in Kathmandu.
const now = new Date("2026-11-30T03:00:00Z");
const chicago = "America/Chicago";
test("calendar phrases follow the tenant's local date and offset", () => {
  for (const [date, time, zone, instant] of [
    ["today", "3 PM", chicago, "2026-11-29T21:00:00.000Z"],
    ["today", "3 PM", "Asia/Kathmandu", "2026-11-30T09:15:00.000Z"],
    ["tomorrow", "midnight", chicago, "2026-11-30T06:00:00.000Z"],
    ["next Tuesday", "16:00", chicago, "2026-12-01T22:00:00.000Z"],
    ["next Monday", "noon", "Asia/Kathmandu", "2026-12-07T06:15:00.000Z"],
    ["2028-02-29", "12:01 am", chicago, "2028-02-29T06:01:00.000Z"],
    ["2026-07-01", "12 pm", chicago, "2026-07-01T17:00:00.000Z"],
  ])
    assert.deepEqual(resolveDateTime(date, time, zone, now), {
      status: "resolved",
      instant,
    });
});

test("clock changes surface missing or repeated local times", () => {
  assert.deepEqual(resolveDateTime("2026-03-08", "2:30 AM", chicago, now), {
    status: "nonexistent",
  });
  assert.deepEqual(resolveDateTime("2026-11-01", "1:30 AM", chicago, now), {
    status: "ambiguous",
    instants: ["2026-11-01T06:30:00.000Z", "2026-11-01T07:30:00.000Z"],
  });
  assert.deepEqual(
    resolveDateTime("2026-04-05", "01:45", "Australia/Lord_Howe", now),
    {
      status: "ambiguous",
      instants: ["2026-04-04T14:45:00.000Z", "2026-04-04T15:15:00.000Z"],
    },
  );
});

test("incomplete times and impossible dates require clarification", () => {
  for (const time of ["4", "0 am", "13:00 pm", "24:00", "15:60", ""])
    assert.deepEqual(resolveDateTime("today", time, chicago, now), {
      status: "invalid-time",
    });
  for (const date of ["", "2026-02-29", "2026-13-01", "soon"])
    assert.deepEqual(resolveDateTime(date, "noon", chicago, now), {
      status: "invalid-date",
    });
  for (const zone of ["", "Test/Missing"])
    assert.throws(
      () => resolveDateTime("today", "noon", zone, now),
      RangeError,
    );
});
