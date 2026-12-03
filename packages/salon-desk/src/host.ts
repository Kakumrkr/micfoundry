import { createActionServer } from "@voice-toolkit/action-server";
import { salonContext } from "./action-context.js";
import { salonManifest } from "./actions.js";
import { permissionsFor } from "./model.js";
import { readActions } from "./read-actions.js";
import type { SalonData } from "./store.js";
import { writeActions } from "./write-actions.js";

/** Describe the same actions and handlers used by the salon host. */
export function salonActionConfiguration(data: SalonData, tenantId: string) {
  const salon = salonContext(data, tenantId);
  return {
    manifest: salonManifest,
    handlers: new Map(Object.entries({ ...readActions(salon), ...writeActions(salon) })),
  };
}

/** Bind one page's host to a staff session already authenticated by the caller. */
export function createSalonHost({
  data,
  journalDirectory,
  signedIn,
  spokenDecisions,
}: {
  data: SalonData;
  journalDirectory: string;
  signedIn: { tenantId: string; staffId: string };
  spokenDecisions?: boolean;
}) {
  const { tenantId, staffId } = signedIn;
  const member = data.staff(tenantId).find(({ id }) => id === staffId);
  if (!member) throw new Error("Unknown signed-in staff member");
  const permissions = permissionsFor(member.role);
  const user = { tenantId, userId: member.id, permissions };
  const server = createActionServer({
    journalDirectory,
    ...salonActionConfiguration(data, tenantId),
    ...(spokenDecisions !== undefined && { spokenDecisions }),
    authenticate: () => user,
  });
  const tools = salonManifest
    .toMcpTools()
    .tools.filter(({ name }) => permissions.includes(name));
  return { ...server, tools };
}
