import type { ExecutionStatus } from "@voice-toolkit/action-server";
import type { Confirmation } from "@voice-toolkit/browser-sdk/protocol";
import { type Send, sendCommand } from "./action-client.js";
import type { Conversation } from "./conversation.js";
import type { VoiceTurn } from "./voice-turn.js";

const yes = /^(?:yes|yeah|yep|sure|confirm|do it|go ahead|that's right)$/;
const no = /^(?:no|nope|cancel|don't|stop|never mind)(?: thank you)?$/;
const details =
	/\p{N}|\b(?:today|tomorrow|yesterday|tonight|monday|tuesday|wednesday|thursday|friday|saturday|sunday|weekend|morning|afternoon|evening|noon|midnight|half|quarter|zero|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|thirteen|fourteen|fifteen|sixteen|seventeen|eighteen|nineteen|twenty|thirty|forty|fifty|sixty|seventy|eighty|ninety|hundred|thousand|first|second|third|fourth|fifth|last)\b/iu;
const relativeDay = /\b(?:next|this|last)\s+(?:week|month|year)\b/i;
const nameWithCue =
	/\b(?:with|for|named|called|use|instead of)\s+([\p{L}][\p{L}'’-]*)/iu;
const replacementName =
	/\b(?:actually|but)\s*,?\s*([\p{L}][\p{L}'’-]*)(?:\s+(?:please|instead))?$/iu;
const properName = /(?<![\p{L}'’-])\p{Lu}[\p{Ll}'’-]+/gu;
const nonNames =
	/^(?:actually|affirmative|all|anyone|anything|cool|fine|good|great|hello|hey|hi|maybe|negative|neither|next|nothing|okay|ok|perhaps|please|possibly|probably|repeat|someone|something|thanks|that|this|unsure|whatever|what|when|where|which|who|why|yup|yikes|right|sorry|wait|later|earlier|how|it|me|them|him|her|us|you|somebody|everybody|anybody|now|instead|the|a|an|my|your|our|their|his|and|or|not)$/i;

function classify(text: string) {
	const words = text
		.normalize("NFKC")
		.replace(/[’‘]/g, "'")
		.replace(/^[\s.!?,]+|[\s.!?,]+$/g, "")
		.replace(/\s+/g, " ");
	const normalized = words.toLowerCase();
	if (yes.test(normalized)) return "yes";
	if (no.test(normalized)) return "no";
	const likelyName = (part: string) => {
		const word = part.toLowerCase();
		return !yes.test(word) && !no.test(word) && !nonNames.test(word);
	};
	const cue = (nameWithCue.exec(words) ?? replacementName.exec(words))?.[1];
	// Capitalization at the start of a sentence is weaker evidence than a name within it.
	const named = Array.from(words.matchAll(properName)).some(
		({ 0: part, index }) =>
			(index > 0 || part === words || words === `${part} instead`) &&
			likelyName(part),
	);
	if (
		details.test(words) ||
		relativeDay.test(words) ||
		(cue && likelyName(cue)) ||
		named
	)
		return "edit";
	return "unclear";
}

function reference({ request, proposal, operation }: Confirmation) {
	return { request, proposal, ...(operation && { operation }) };
}

async function dismiss(turn: VoiceTurn, memory: Conversation) {
	const current = memory.spokenConfirmation;
	if (!current) return;
	memory.spokenConfirmation = undefined;
	await turn.emit({
		type: "confirmation-dismissed",
		...reference(current.card),
	});
}

export async function presentConfirmation(
	turn: VoiceTurn,
	memory: Conversation,
	card: Confirmation,
	readBack: string,
) {
	const state = { card, readBack, played: false, reminded: false };
	memory.spokenConfirmation = state;
	await turn.emit({
		type: "confirmation",
		confirmation: { ...card, readBack },
	});
	return state;
}

type Next =
	| { kind: "model"; revise?: ExecutionStatus }
	| { kind: "repeat"; answer: string }
	| { kind: "handled" };

export async function handleSpokenConfirmation(
	turn: VoiceTurn,
	memory: Conversation,
	text: string,
	send: Send,
): Promise<Next> {
	const pending = memory.references.pendingProposal;
	if (pending) {
		const state = await sendCommand(
			send,
			{ operation: "status", request: pending.request },
			turn.signal,
		);
		turn.signal.throwIfAborted();
		memory.refreshProposal(state);
	}
	const current = memory.spokenConfirmation;
	if (current) {
		const { card } = current;
		const state =
			card.operation === "undo"
				? await sendCommand(
						send,
						{ operation: "status", request: card.request },
						turn.signal,
					)
				: memory.references.pendingProposal;
		turn.signal.throwIfAborted();
		if (
			state?.proposal !== card.proposal ||
			(card.operation === "undo" && state.undo !== "available")
		)
			await dismiss(turn, memory);
	}
	if (turn.text !== undefined) return { kind: "model" };
	const intent = classify(text);
	const proposed = memory.references.pendingProposal;
	const visible = memory.spokenConfirmation;
	if (intent === "edit" && (proposed || visible)) {
		await dismiss(turn, memory);
		return { kind: "model", ...(proposed && { revise: proposed }) };
	}
	if (!proposed && !visible)
		return intent === "yes" || intent === "no"
			? { kind: "handled" }
			: { kind: "model" };
	if (visible?.played && (intent === "yes" || intent === "no")) {
		await turn.emit({
			type: "spoken-decision",
			...reference(visible.card),
			decision: intent,
		});
		return { kind: "handled" };
	}
	if (visible && !visible.reminded) {
		visible.reminded = true;
		visible.played = false;
		return { kind: "repeat", answer: visible.readBack };
	}
	return { kind: "handled" };
}

export function armAfterPlayback(turn: VoiceTurn, memory: Conversation) {
	const current = memory.spokenConfirmation;
	if (!current) return;
	turn.onReadBackPlayed?.(() => {
		if (!turn.signal.aborted && memory.spokenConfirmation === current)
			current.played = true;
	});
}
