import {
  type ActionDeclaration,
  defineActions,
} from "@voice-toolkit/action-server";

const phrase = { type: "string", minLength: 1, maxLength: 120 } as const;
const day = {
  ...phrase,
  description:
    'Use "today", "tomorrow", a weekday name, or a YYYY-MM-DD date. Keep relative days exactly as spoken.',
};
const recordId = { type: "string", minLength: 1, maxLength: 32 } as const;

function action(
  name: string,
  effect: ActionDeclaration["effect"],
  description: string,
  properties: Record<string, typeof phrase | typeof recordId>,
  required: string[] = [],
): ActionDeclaration {
  return {
    name,
    effect,
    description,
    inputSchema: {
      type: "object",
      properties,
      required,
      additionalProperties: false,
    },
  };
}

export const salonManifest = defineActions([
  action(
    "listAppointments",
    "read",
    "Look up appointments by day, staff, client or time. Day defaults to today. Use AM or PM. To select a previously offered appointment by ordinal, pass the reply as clientName. Use the returned appointment ID for changes.",
    { day, staffName: phrase, clientName: phrase, time: phrase },
  ),
  action(
    "findOpenSlots",
    "read",
    "Find up to five available start times for a service on a day, optionally with a particular staff member or after a given time. Use AM or PM for times.",
    { day, serviceName: phrase, staffName: phrase, after: phrase },
    ["day", "serviceName"],
  ),
  action(
    "lookupClient",
    "read",
    "Find a client by name. The result includes the client ID, phone and staff note when one client matches.",
    { name: phrase },
    ["name"],
  ),
  action(
    "createBooking",
    "write",
    "Propose booking a client by their exact ID from lookupClient. Specify service, day, and time with AM or PM. If staff is omitted the host chooses an available staff member.",
    {
      clientId: recordId,
      serviceName: phrase,
      day,
      time: phrase,
      staffName: phrase,
    },
    ["clientId", "serviceName", "day", "time"],
  ),
  action(
    "moveAppointment",
    "write",
    "Propose moving one appointment by its exact ID from listAppointments. Specify a time with AM or PM. Omitted day or staff stays as booked.",
    { appointmentId: recordId, day, time: phrase, staffName: phrase },
    ["appointmentId", "time"],
  ),
  action(
    "cancelAppointment",
    "destructive",
    "Prepare a confirmation card for cancelling one appointment by its exact ID from listAppointments. Call this as soon as one appointment matches the user's cancellation request. This only prepares the card. The host asks whether to apply the cancellation.",
    { appointmentId: recordId },
    ["appointmentId"],
  ),
]);
