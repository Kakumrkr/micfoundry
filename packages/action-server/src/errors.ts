/** A rejected client command that the host can safely distinguish from a service failure. */
export class ActionRequestError extends Error {}
export class UnknownRequestError extends ActionRequestError {}
