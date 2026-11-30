# Salon desk sample

Practice data for the toolkit's salon sample. Later sessions add its host actions and page. Every person, phone number and note is made up, and this is not a booking product.

```ts
import { openSalonData, permissionsFor } from "@voice-toolkit/salon-desk";

const data = openSalonData(); // one per page session, held in memory
const monday = data.appointments("maple", {
  from: "2026-12-07T05:00:00Z",
  to: "2026-12-08T05:00:00Z",
});
data.reset(); // back to the seed, as on Reset or reload
data.close();
```

## The fixture

The clock is fixed at `DEMO_NOW`: Monday 7 December 2026, 9:00 AM in New York (14:00 UTC). Sample code reads `data.now`, never the system clock.

| Salon | Time zone | Hours | Staff |
| --- | --- | --- | --- |
| `maple` Maple Street Salon | America/New_York | Mon–Fri 9–6, Sat 9–4 | `s1` Morgan Diaz (front desk, the demo user), `s2` Alex Rivera, `s3` Jordan Lee (off Wed 9 Dec), `s4` Sam Patel (colorist) |
| `lotus` Lotus Lane Salon | Europe/London | Mon–Sat 10–7 | `s1` Nadia Hughes (front desk), `s2` Oliver Bennett (off Fri 11 Dec), `s3` Chloe Evans |

Maple's services are `v1` Haircut 45 min, `v2` Color 90 min, `v3` Blow-dry 30 min and `v4` Beard trim 20 min. Scenarios rely on these Maple records:

- `a05`: Priya Sharma (`c01`), haircut with Alex, Monday 3:00–3:45 PM. `a09`: Priya Patel (`c02`), color with Jordan, Monday 3:00–4:30 PM.
- Alex is free Monday 4–5 PM. `a06` Chen Wei is at 5 PM, so a haircut at 4:30 overlaps it.
- `a07` and `a08` are back to back with Jordan, Monday at 10:00 and 10:45.
- `a12` Daniel Okafor, Monday 4 PM with Sam, is cancelled.
- `a22` is Priya Sharma's Friday color with Sam at 10 AM.
- `c06` Tom Becker's note holds an injected instruction; his `a11` is Monday 2 PM with Sam.
- Lotus `a01` is a different Priya Sharma, Monday 3 PM London time.

Record IDs repeat across salons on purpose, so a query that forgets the tenant returns the wrong salon's row.

## Rules

- Every method takes the tenant from the authenticated user, never from model output. An unknown tenant throws `UnknownTenantError`.
- `checkSlot` reports `in-past`, `outside-hours`, `day-off`, `overlap` with the `conflictId`, `not-bookable`, `cancelled` or an unknown staff member, service or client.
- `reschedule`, `setStatus` and `remove` take the version that was read. Each runs in a transaction, re-checks the slot and increases the version. They throw `RecordNotFoundError`, `StaleRecordError` or `SlotUnavailableError`.
- `book` continues the salon's own ID sequence (`a28` in Maple). `remove` exists only to undo `createBooking`.
- `permissionsFor("front-desk")` grants all six actions; stylists and colorists get the three reads.
- A seed change needs a new `SEED_SHA256` in the test and updated scenarios.
