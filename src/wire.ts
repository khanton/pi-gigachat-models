/**
 * GigaChat wire format.
 *
 * GigaChat speaks a variant of the legacy OpenAI Chat Completions protocol:
 *
 * - tools are declared through `functions` (name/description/parameters),
 * - the assistant replies with `function_call: { name, arguments }` where
 *   `arguments` is a JSON object, not a string,
 * - tool results travel as `role: "function"` messages whose `content` is a
 *   stringified JSON object,
 * - only one `function_call` may appear per assistant message.
 *
 * This module contains no pi runtime imports so it can be unit tested on its
 * own; the chat stream in `stream.ts` drives it.
 */

import type { Message, Tool, ToolCall, ToolResultMessage } from "@earendil-works/pi-ai";

/** Text used in place of image blocks that are not forwarded as attachments. */
const IMAGE_PLACEHOLDER = "[image omitted]";

/** Text used in the message whose images travel in its own `attachments` array. */
const IMAGE_ATTACHED = "[image attached]";

/** An image block taken from a pi transcript, ready to be uploaded. */
export interface ImageInput {
	data: string;
	mimeType: string;
}

/** Collect image blocks that can be uploaded as GigaChat attachments. */
export function extractImages(content: unknown): ImageInput[] {
	if (!Array.isArray(content)) return [];
	const images: ImageInput[] = [];
	for (const block of content) {
		if (!block || typeof block !== "object") continue;
		const record = block as Record<string, unknown>;
		if (record.type !== "image") continue;
		const data = typeof record.data === "string" ? record.data : undefined;
		const mimeType = typeof record.mimeType === "string" ? record.mimeType : "image/jpeg";
		if (data) images.push({ data, mimeType });
	}
	return images;
}

/**
 * Most images GigaChat accepts in one request; extra pictures are dropped.
 * The limit is documented alongside the one-image-per-message rule.
 */
export const MAX_IMAGES_PER_REQUEST = 10;

/**
 * Indexes of the messages whose images should be uploaded for this request.
 *
 * GigaChat reads images from the `attachments` array of the message that owns
 * them, so every picture keeps travelling with the message it came in, and an
 * older screenshot stays visible on later turns without being re-sent. Pictures
 * beyond {@link MAX_IMAGES_PER_REQUEST}, counted from the newest message
 * backwards, are left out.
 */
export function findAttachmentImageIndices(messages: readonly Message[]): number[] {
	const indices: number[] = [];
	let images = 0;
	for (let index = messages.length - 1; index >= 0; index--) {
		const message = messages[index];
		// A tool result carries pictures too: `read` returns a screenshot as an
		// image block, and GigaChat must receive it like any pasted picture.
		if (!message || (message.role !== "user" && message.role !== "toolResult")) continue;
		const count = extractImages(message.content).length;
		if (count === 0) continue;
		if (images + count > MAX_IMAGES_PER_REQUEST) break;
		images += count;
		indices.push(index);
	}
	return indices.reverse();
}

export interface GigaChatFunctionCall {
	name: string;
	arguments: Record<string, unknown>;
}

export interface GigaChatMessage {
	role: "system" | "user" | "assistant" | "function";
	content: string;
	function_call?: GigaChatFunctionCall;
	functions_state_id?: string;
	name?: string;
	/**
	 * Uploaded file ids for the pictures this very message carries.
	 *
	 * GigaChat reads images from the message object, not from the request: the
	 * array goes next to `content` and holds plain id strings. A request-level
	 * `attachments` field is ignored without an error, which makes the picture
	 * silently disappear from the model's view.
	 */
	attachments?: string[];
}

export interface GigaChatFunctionDescription {
	name: string;
	description?: string;
	parameters?: unknown;
}

export interface GigaChatRequest {
	model: string;
	messages: GigaChatMessage[];
	functions?: GigaChatFunctionDescription[];
	function_call?: "auto" | "none";
	stream: boolean;
	max_tokens?: number;
	temperature?: number;
	update_interval?: number;
	[key: string]: unknown;
}

export interface GigaChatUsage {
	prompt_tokens?: number;
	completion_tokens?: number;
	total_tokens?: number;
	precached_prompt_tokens?: number;
}

export interface GigaChatFunctionCallDelta {
	name?: string;
	arguments?: unknown;
}

export interface GigaChatChoice {
	index?: number;
	delta?: {
		role?: string;
		content?: string | null;
		function_call?: GigaChatFunctionCallDelta;
		functions_state_id?: string;
	};
	message?: {
		role?: string;
		content?: string | null;
		function_call?: GigaChatFunctionCallDelta;
		functions_state_id?: string;
	};
	finish_reason?: string | null;
}

export interface GigaChatChunk {
	model?: string;
	created?: number;
	choices?: GigaChatChoice[];
	usage?: GigaChatUsage;
}

/**
 * Signature stored on a pi tool call so the `functions_state_id` of the
 * response that produced it can be replayed on the next request. Wrapped in an
 * object so other providers' replay parsers ignore it.
 */
export function encodeToolSignature(functionsStateId: string): string {
	return JSON.stringify({ gigachat: { functionsStateId } });
}

export function decodeFunctionsStateId(signature: string | undefined): string | undefined {
	if (!signature) return undefined;
	try {
		const parsed: unknown = JSON.parse(signature);
		if (!parsed || typeof parsed !== "object") return undefined;
		const gigachat = (parsed as Record<string, unknown>).gigachat;
		if (!gigachat || typeof gigachat !== "object") return undefined;
		const stateId = (gigachat as Record<string, unknown>).functionsStateId;
		return typeof stateId === "string" && stateId.length > 0 ? stateId : undefined;
	} catch {
		return undefined;
	}
}

/** How an image block is rendered into the text GigaChat receives. */
export type ImageTextMode =
	/** The picture travels in `attachments`; a text note points at it. */
	| "attached"
	/** The picture is not sent this turn. */
	| "placeholder"
	/** Neither sent nor mentioned. */
	| "omit";

/**
 * Flatten pi content blocks into plain text, dropping thinking blocks.
 *
 * A message whose images travel in its own `attachments` array must not read
 * like a picture was dropped.
 */
export function blocksToText(content: unknown, options: { images?: ImageTextMode } = {}): string {
	if (typeof content === "string") return content;
	if (!Array.isArray(content)) return "";
	const mode = options.images ?? "placeholder";
	const parts: string[] = [];
	for (const block of content) {
		if (!block || typeof block !== "object") continue;
		const record = block as Record<string, unknown>;
		if (record.type === "text" && typeof record.text === "string") {
			parts.push(record.text);
		} else if (record.type === "image" && mode !== "omit") {
			parts.push(mode === "attached" ? IMAGE_ATTACHED : IMAGE_PLACEHOLDER);
		}
	}
	return parts.join("\n");
}

function isToolCallBlock(block: unknown): block is ToolCall {
	return Boolean(block) && typeof block === "object" && (block as { type?: string }).type === "toolCall";
}

/**
 * Turn a tool result into the JSON-in-a-string body GigaChat expects. Text that
 * already is valid JSON is passed through untouched; anything else is wrapped
 * so the model always receives a JSON object.
 */
export function toFunctionContent(text: string, isError = false): string {
	const trimmed = text.trim();
	if (trimmed.length === 0) return isError ? JSON.stringify({ error: "Tool failed without a message." }) : "{}";
	try {
		const parsed: unknown = JSON.parse(trimmed);
		if (isError) {
			return JSON.stringify({ error: parsed });
		}
		if (parsed !== null && typeof parsed === "object") return trimmed;
	} catch {
		// Not JSON: wrap it below.
	}
	return JSON.stringify(isError ? { error: trimmed } : { result: trimmed });
}

function toolResultContent(message: ToolResultMessage, images: ImageTextMode = "placeholder"): string {
	return toFunctionContent(blocksToText(message.content, { images }), message.isError);
}

function findToolResult(messages: readonly Message[], start: number, toolCallId: string): ToolResultMessage | undefined {
	for (let index = start; index < messages.length; index++) {
		const message = messages[index];
		if (!message) continue;
		if (message.role === "toolResult" && message.toolCallId === toolCallId) return message;
	}
	return undefined;
}

/**
 * Convert a pi transcript into GigaChat messages.
 *
 * GigaChat accepts a single leading system message and at most one
 * `function_call` per assistant message, so an assistant turn with several tool
 * calls is expanded into one assistant/function message pair per call. That
 * keeps every `function_call` paired with its result, which GigaChat requires
 * in history.
 */
export function buildMessages(options: {
	systemPrompt: string;
	messages: readonly Message[];
	/**
	 * Uploaded file ids per index into `messages`. The message they belong to
	 * carries the first id in its own `attachments` array and points at the picture
	 * instead of looking like the image was dropped; further ids become `user`
	 * messages of their own, because a GigaChat message holds a single picture.
	 * Every image without an id becomes {@link IMAGE_PLACEHOLDER}.
	 */
	imageAttachments?: ReadonlyMap<number, readonly string[]>;
}): GigaChatMessage[] {
	const result: GigaChatMessage[] = [];
	const systemPrompt = options.systemPrompt.trim();
	if (systemPrompt.length > 0) result.push({ role: "system", content: systemPrompt });

	// A picture that could not be uploaded for its own message is announced as a
	// placeholder, so the transcript keeps the hint that something was there.
	const attachmentsFor = (index: number): string[] => [...(options.imageAttachments?.get(index) ?? [])];
	const imageMode = (index: number): ImageTextMode =>
		attachmentsFor(index).length > 0 ? "attached" : "placeholder";

	// GigaChat keeps only the first picture of a message and drops the rest
	// silently, so a message that carried several images gets one id and the
	// others follow as small user messages of their own.
	const pushExtraImages = (extras: readonly string[]): void => {
		for (const id of extras) result.push({ role: "user", content: IMAGE_ATTACHED, attachments: [id] });
	};

	const consumedResults = new Set<string>();

	for (let index = 0; index < options.messages.length; index++) {
		const message = options.messages[index];
		if (!message) continue;

		if (message.role === "system") continue; // Folded into the leading system message.

		if (message.role === "user") {
			const text = blocksToText(message.content, { images: imageMode(index) });
			const [primary, ...extras] = attachmentsFor(index);
			const msg: GigaChatMessage = {
				role: "user",
				content: text,
				...(primary ? { attachments: [primary] } : {}),
			};
			if (msg.content.length > 0 || primary) result.push(msg);
			pushExtraImages(extras);
			continue;
		}

		if (message.role === "toolResult") {
			if (consumedResults.has(message.toolCallId)) continue;
			const [primary, ...extras] = attachmentsFor(index);
			result.push({
				role: "function",
				content: toolResultContent(message, imageMode(index)),
				name: message.toolName,
				...(primary ? { attachments: [primary] } : {}),
			});
			pushExtraImages(extras);
			continue;
		}

		if (message.role !== "assistant") continue;

		const text = blocksToText(message.content, { images: "omit" }).trim();
		const calls = message.content.filter(isToolCallBlock);
		if (calls.length === 0) {
			if (text.length > 0) result.push({ role: "assistant", content: text });
			continue;
		}

		const functionsStateId = calls.map((call) => decodeFunctionsStateId(call.thoughtSignature)).find(Boolean);
		calls.forEach((call, callIndex) => {
			result.push({
				role: "assistant",
				content: callIndex === 0 ? text : "",
				function_call: { name: call.name, arguments: call.arguments },
				...(functionsStateId ? { functions_state_id: functionsStateId } : {}),
			});

			const toolResult = findToolResult(options.messages, index + 1, call.id);
			if (toolResult) {
				consumedResults.add(call.id);
				const toolResultIndex = options.messages.indexOf(toolResult);
				const [primary, ...extras] = attachmentsFor(toolResultIndex);
				result.push({
					role: "function",
					content: toolResultContent(toolResult, imageMode(toolResultIndex)),
					name: call.name,
					...(primary ? { attachments: [primary] } : {}),
				});
				pushExtraImages(extras);
			} else {
				result.push({
					role: "function",
					content: JSON.stringify({ error: "Tool result is missing from the conversation." }),
					name: call.name,
				});
			}
		});
	}

	return result;
}

/**
 * GigaChat accepts a narrower JSON Schema subset than pi tools may provide.
 * In particular, its validator rejects union-valued `type` fields such as
 * `type: ["string", "null"]` (reported as `properties.<name>.type is wrong`).
 * Flatten nullable type unions to their non-null type and recurse through
 * objects/arrays while retaining the rest of each schema.
 */
export function normalizeFunctionSchema(value: unknown): unknown {
	if (Array.isArray(value)) return value.map(normalizeFunctionSchema);
	if (!value || typeof value !== "object") return value;

	const schema = value as Record<string, unknown>;
	const normalized: Record<string, unknown> = {};
	for (const [key, child] of Object.entries(schema)) {
		if (key === "type" && Array.isArray(child)) {
			const type = child.find((item) => item !== "null");
			normalized.type = typeof type === "string" ? type : "object";
		} else if (key === "anyOf" || key === "oneOf") {
			// GigaChat rejects schema unions. Keep the first representable branch;
			// nullable unions have their null branch removed below.
			const branches = Array.isArray(child) ? child : [];
			const selected = branches.find((branch) => {
				if (!branch || typeof branch !== "object") return false;
				const branchType = (branch as Record<string, unknown>).type;
				return branchType !== "null";
			});
			if (selected !== undefined) Object.assign(normalized, normalizeFunctionSchema(selected));
		} else if (key === "properties" && child && typeof child === "object" && !Array.isArray(child)) {
			const properties: Record<string, unknown> = {};
			for (const [name, property] of Object.entries(child as Record<string, unknown>)) {
				const propertySchema = property && typeof property === "object" ? property as Record<string, unknown> : {};
				// The GigaChat validator rejects `exclude` schemas exposed by pi tools
				// (often a union of string and string[]); this is an optional
				// convenience argument, so omit it rather than send an invalid schema.
				if (name === "exclude" && (Array.isArray(propertySchema.type) || propertySchema.anyOf || propertySchema.oneOf)) continue;
				properties[name] = normalizeFunctionSchema(property);
			}
			normalized[key] = properties;
		} else if (key === "required" && Array.isArray(child)) {
			const sourceProperties = schema.properties;
			const excluded = sourceProperties && typeof sourceProperties === "object"
				? Object.entries(sourceProperties as Record<string, unknown>)
					.filter(([name, property]) => name === "exclude" && property && typeof property === "object" &&
						(Array.isArray((property as Record<string, unknown>).type) || (property as Record<string, unknown>).anyOf || (property as Record<string, unknown>).oneOf))
					.map(([name]) => name)
				: [];
			normalized[key] = child.filter((name) => typeof name !== "string" || !excluded.includes(name));
		} else {
			normalized[key] = normalizeFunctionSchema(child);
		}
	}
	return normalized;
}

/** Convert pi tool declarations into GigaChat `functions` entries. */
export function buildFunctions(tools: readonly Tool[]): GigaChatFunctionDescription[] {
	return tools.map((tool) => ({
		name: tool.name,
		...(tool.description ? { description: tool.description } : {}),
		parameters: normalizeFunctionSchema(tool.parameters),
	}));
}

export interface BuildRequestOptions {
	model: string;
	systemPrompt: string;
	messages: readonly Message[];
	tools: readonly Tool[];
	maxTokens?: number;
	temperature?: number;
	toolChoice?: "auto" | "none";
	stream: boolean;
	samplingParams?: Record<string, unknown>;
	/** Uploaded file ids per index into `messages`; see {@link findAttachmentImageIndices}. */
	imageAttachments?: ReadonlyMap<number, readonly string[]>;
}

/** Assemble the JSON body for `POST /chat/completions`. */
export function buildRequest(options: BuildRequestOptions): GigaChatRequest {
	const functions = options.tools.length > 0 ? buildFunctions(options.tools) : undefined;
	const request: GigaChatRequest = {
		model: options.model,
		messages: buildMessages({
			systemPrompt: options.systemPrompt,
			messages: options.messages,
			...(options.imageAttachments ? { imageAttachments: options.imageAttachments } : {}),
		}),
		stream: options.stream,
		update_interval: 0,
	};

	if (functions) {
		request.functions = functions;
		request.function_call = options.toolChoice === "none" ? "none" : "auto";
	}
	if (typeof options.maxTokens === "number" && options.maxTokens > 0) {
		request.max_tokens = options.maxTokens;
	}
	if (typeof options.temperature === "number") {
		request.temperature = options.temperature;
	}
	if (options.samplingParams) {
		Object.assign(request, options.samplingParams);
	}

	return request;
}

/**
 * Yield the payload of every server-sent event. Handles events split across
 * network chunks and both LF and CRLF line endings.
 */
export async function* iterateSseData(body: ReadableStream<Uint8Array>): AsyncGenerator<string> {
	const reader = body.getReader();
	const decoder = new TextDecoder();
	const dataLines: string[] = [];
	let buffer = "";
	let completed = false;

	const flush = (): string | undefined => {
		if (dataLines.length === 0) return undefined;
		const payload = dataLines.join("\n");
		dataLines.length = 0;
		return payload;
	};

	try {
		while (true) {
			const { done, value } = await reader.read();
			if (done) {
				completed = true;
				break;
			}
			buffer += decoder.decode(value, { stream: true });

			let newline = buffer.indexOf("\n");
			while (newline >= 0) {
				const rawLine = buffer.slice(0, newline);
				buffer = buffer.slice(newline + 1);
				const line = rawLine.endsWith("\r") ? rawLine.slice(0, -1) : rawLine;

				if (line.length === 0) {
					const payload = flush();
					if (payload !== undefined) yield payload;
				} else if (line.startsWith("data:")) {
					const value_ = line.slice(5);
					dataLines.push(value_.startsWith(" ") ? value_.slice(1) : value_);
				}

				newline = buffer.indexOf("\n");
			}
		}

		buffer += decoder.decode();
		const tail = buffer.endsWith("\r") ? buffer.slice(0, -1) : buffer;
		if (tail.startsWith("data:")) {
			const value_ = tail.slice(5);
			dataLines.push(value_.startsWith(" ") ? value_.slice(1) : value_);
		}
		const payload = flush();
		if (payload !== undefined) yield payload;
	} finally {
		if (!completed) {
			try {
				await reader.cancel();
			} catch {
				// Preserve the original stream error or consumer cancellation.
			}
		}
		reader.releaseLock();
	}
}

/** Map a GigaChat finish reason onto pi's stop reasons. */
export function mapFinishReason(reason: string): {
	stopReason: "stop" | "length" | "toolUse" | "error";
	errorMessage?: string;
} {
	switch (reason) {
		case "stop":
			return { stopReason: "stop" };
		case "length":
			return { stopReason: "length" };
		case "function_call":
			return { stopReason: "toolUse" };
		case "function_call_error":
			return {
				stopReason: "error",
				errorMessage: "GigaChat produced invalid arguments for a function call.",
			};
		case "blacklist":
		case "request_blacklist":
		case "request_whitelist":
		case "request_filter":
		case "response_blacklist":
			return {
				stopReason: "error",
				errorMessage: `GigaChat refused the request or response (finish_reason: ${reason}).`,
			};
		default:
			return { stopReason: "stop" };
	}
}

/**
 * GigaChat reports context overflow in Russian. Normalize that wording so pi's
 * overflow detection can recognize it and trigger compaction.
 */
export function normalizeOverflowMessage(message: string): string {
	if (/context[_ ]length[_ ]exceeded/i.test(message)) return message;
	if (/(\u043a\u043e\u043d\u0442\u0435\u043a\u0441\u0442|context)/i.test(message) && /(\u043f\u0440\u0435\u0432\u044b\u0448|\u043f\u0440\u0435\u0432\u044b\u0448\u0435\u043d|exceed|too long|too large)/i.test(message)) {
		return `context_length_exceeded: ${message}`;
	}
	return message;
}