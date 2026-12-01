import type {
	CompletedChange,
	ExecutionStatus,
	ProposalResult,
} from "@voice-toolkit/action-server";
import type { JsonObject } from "@voice-toolkit/browser-sdk/protocol";

type ProposalCommand =
	| {
			operation: "propose" | "prefetch";
			request: string;
			action: string;
			input: JsonObject;
	  }
	| {
			operation: "revise";
			request: string;
			proposal: string;
			action: string;
			input: JsonObject;
	  };
type StateCommand =
	| { operation: "execute"; request: string; proposal: string }
	| { operation: "status"; request: string };
type HistoryCommand = { operation: "history" };
type Command = ProposalCommand | StateCommand | HistoryCommand;
export type Send = (
	command: Command,
	signal?: AbortSignal,
) => Promise<Response>;

export function sendCommand(
	send: Send,
	command: ProposalCommand,
	signal?: AbortSignal,
): Promise<ProposalResult>;
export function sendCommand(
	send: Send,
	command: StateCommand,
	signal?: AbortSignal,
): Promise<ExecutionStatus>;
export function sendCommand(
	send: Send,
	command: HistoryCommand,
	signal?: AbortSignal,
): Promise<CompletedChange[]>;
export async function sendCommand(
	send: Send,
	command: Command,
	signal?: AbortSignal,
) {
	signal?.throwIfAborted();
	const response = await send(command, signal);
	signal?.throwIfAborted();
	if (!response.ok)
		throw new Error(`Action server returned HTTP ${response.status}`);
	return response.json();
}
