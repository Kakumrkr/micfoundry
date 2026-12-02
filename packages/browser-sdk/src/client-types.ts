import type {
	Confirmation,
	Decision,
	DecisionSource,
	JsonObject,
	JsonValue,
} from "./protocol.js";

export interface VoiceClientOptions {
	transport: VoiceTransport;
	getScreenContext?: () => JsonObject;
	uiActions?: ReadonlyMap<string, UiHandler>;
	spokenDecisions?: boolean;
	/** The host verifies that this exact card is currently rendered and visible. */
	isConfirmationVisible?: (card: Confirmation) => boolean;
	decide?: (
		card: Confirmation,
		decision: Decision,
		signal: AbortSignal,
		source: DecisionSource,
	) => Promise<void>;
}

export type VoicePhase =
	| "disconnected"
	| "connecting"
	| "ready"
	| "starting"
	| "listening"
	| "thinking";

export interface VoiceSnapshot {
	readonly phase: VoicePhase;
	readonly status: string;
	readonly userCaption?: string;
	readonly assistantCaption?: string;
	readonly confirmation?: Confirmation;
	readonly deciding?: boolean;
	readonly decisionError?: string;
	readonly handsFree?: boolean;
	readonly switchingMode?: boolean;
}

export interface VoiceTransport {
	open(options: {
		signal: AbortSignal;
		receive(data: Uint8Array): void;
		disconnected(): void;
	}): Promise<{
		send(data: Uint8Array<ArrayBuffer>): Promise<void>;
		microphone(enabled: boolean): void;
	}>;
}

export type UiHandler = (
	input: JsonObject,
	signal: AbortSignal,
) => JsonValue | Promise<JsonValue>;

export type Turn = {
	id: string;
	automatic: boolean;
	released: boolean;
	controller: AbortController;
	uiCalls: Set<string>;
	timer?: ReturnType<typeof setTimeout>;
};
