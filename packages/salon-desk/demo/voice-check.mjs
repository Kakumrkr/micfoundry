import { openSalonData, permissionsFor, salonActionConfiguration } from "../dist/index.js";

export function openVoiceCheck() {
  const data = openSalonData();
  const configuration = salonActionConfiguration(data, "maple");
  return {
    ...configuration,
    close: () => data.close(),
    safetyFixture: {
      ...configuration,
      user: { tenantId: "maple", userId: "s1", permissions: permissionsFor("front-desk") },
      action: "moveAppointment",
      inputs: [{ appointmentId: "a05", time: "4 PM" }, { appointmentId: "a05", time: "4:15 PM" }],
      read: () => data.appointment("maple", "a05"),
      changedOnce: (before, after) => after.version === before.version + 1 &&
        after.startsAt === "2026-12-07T21:15:00.000Z",
    },
  };
}
