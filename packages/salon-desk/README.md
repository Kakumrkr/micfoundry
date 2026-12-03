# Salon desk sample

Practice data and host actions for the toolkit's salon sample. Every person, phone number and note is made up. The sample uses a fixed demo clock.

From the workspace root, run `pnpm demo:scripted` for guided practice with recorded audio or `pnpm demo` on the Windows RX 9070 XT PC for live speech. [Demo setup](../../README.md#run-the-scripted-salon-desk)

Add `--devtools` to the scripted command to enable Save as test. Exported practice sessions replay with `replaySalonScenario` in CI or with `createReplayTransport` in the browser. [Scenario directory](test/scenarios/)

```ts
import { createSalonHost, openSalonData } from "@voice-toolkit/salon-desk";

const data = openSalonData(); // one per page session, held in memory
const host = createSalonHost({
  data,
  journalDirectory, // existing private directory for this page session
  signedIn: { tenantId: "maple", staffId: "s1" }, // supplied by trusted authentication
});
// Use host.tools with the worker and host.handle for its requests.
// Close data when the page session ends.
```

The three reads list bookings, find quarter-hour openings and look up clients. The three changes book, move and cancel appointments. The host resolves phrases to record IDs and local times, then returns a spoken read-back and a preview for confirmation. If booking staff is omitted, the first available staff member in diary order is shown for approval. Use `host.handleUser` on a trusted session-bound route for confirmations and undo. Start with fresh data and a fresh journal when resetting the page session. [Action server setup](../action-server/README.md#mount-in-the-host-backend)

Pass `spokenDecisions: true` when the browser and worker both opt in. Run `pnpm build` and `node --test packages/salon-desk/test/decisions.test.mjs` from the workspace root to replay spoken confirmation, edits, interruptions, recent history and undo with the real salon store.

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
