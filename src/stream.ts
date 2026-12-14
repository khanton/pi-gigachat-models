/**
 * GigaChat chat streaming.
 *
 * Implements pi's `streamSimple` contract for the `gigachat-chat` API:
 * normalize the transcript, POST to `/chat/completions` with `stream: true`,
 * turn the server-sent events into pi assistant-message events, and report
 * usage, tool calls and failures.
 */

import {
	type Api,
	type AssistantMessage,
	type AssistantMessageEventStream,
	type Model,
	calculateCost,
	collapseSystemMessages,
	createAssistantMessageEventStream,
	getCurrentSystemPrompt,
	getCurrentTools,
	parseToolCallArguments,
	type SimpleStreamOptions,
	type JsonObject,
	type TextContent,
	type ToolCall,
	type TranscriptContext,
	type Usage,
} from "@earendil-works/pi-ai";

/**
 * Tracing helpers for GigaChat streaming.
 *
 * Emits a structured trace event for each HTTP response and for each parsed
 * SSE chunk so external observers can correlate latency, retries, and usage.
 *
 * Consumers can subscribe via the `onProviderStreamEvent` option; the provider
 * itself does not depend on any subscriber being present.
 */
function emitTrace(event: {
	kind: 'http_response' | 'sse_chunk';
	requestId: string;
	attempt: number;
	ts: number;
	payload?: unknown;
}) {
	const globalWithPi = globalThis as typeof globalThis & {
		pi?: { emitTrace?: (e: unknown) => void };
	};
	try {
		globalWithPi.pi?.emitTrace?.(event);
	} catch {
		// ignore
	}
}



/**
 * Обновляет строку статуса (и fancy footer, если он активен) с процентами использования токенов.
 * - Точные счётчики показываются всегда.
 * - Проценты считаются от того лимита, который расходует счётчик: input и total —
 *   от `model.contextWindow`, output — от `model.maxTokens`. Недоступный лимит
 *   убирает только свою процентную долю, счётчики остаются.
 * - Проценты округляются вниз и ограничены 100%.
 * - Работает и без fancy footer: обновляет обычный статус через onResponse.
 */
function updateTokenUsageStatus(
	model: Model<Api>,
	usage: Usage,
	onResponse?: (response: { status: number; headers: Record<string, string> }, model: Model<Api>) => void,
): void {
	const input = usage.input ?? 0;
	const output = usage.output ?? 0;
	const total = usage.totalTokens ?? input + output;

	const share = (count: number, limit: number | undefined): number | null => {
		if (typeof limit !== 'number' || !Number.isFinite(limit) || limit <= 0) return null;
		return Math.min(100, Math.floor((count / limit) * 100));
	};
	const inputPct = share(input, model.contextWindow);
	const outputPct = share(output, model.maxTokens);
	const totalPct = share(total, model.contextWindow);

	const withShare = (count: number, pct: number | null, label: string): string =>
		pct === null ? `${count} ${label}` : `${count} ${label} (${pct}%)`;

	// Если есть fancy footer — обновляем его; без единого процента не трогаем его вовсе
	const pi = (globalThis as typeof globalThis & {
		pi?: { fancyFooter?: { setLeft?: (text: string) => void } };
	}).pi;
	const hasFancy = typeof pi?.fancyFooter === 'object';
	const footerParts = [
		inputPct === null ? null : `${inputPct}% in`,
		outputPct === null ? null : `${outputPct}% out`,
		totalPct === null ? null : `${totalPct}% total`,
	].filter((part): part is string => part !== null);
	if (hasFancy && footerParts.length > 0) {
		const footerText = `Tokens: ${footerParts.join(' / ')}`;
		try {
			pi.fancyFooter?.setLeft?.(footerText);
		} catch {
			// ignore
		}
	}

	// Обычный статус через onResponse
	if (onResponse) {
		const statusText = [
			withShare(input, inputPct, 'in'),
			withShare(output, outputPct, 'out'),
			withShare(total, totalPct, 'total'),
		].join(' / ');
		onResponse({ status: 200, headers: { 'x-token-usage': `Tokens: ${statusText}` } }, model);
	}
}

import { ENV } from "./constants.ts";
import { gigaChatHeaders } from "./headers.ts";
import { extractErrorMessage } from "./auth.ts";
import { isTlsTrustError, withGigaChatTrust } from "./tls.ts";
import {
	type GigaChatChunk,
	type GigaChatFunctionCallDelta,
	buildRequest,
	extractImages,
	findAttachmentImageIndices,
	encodeToolSignature,
	iterateSseData,
	mapFinishReason,
	normalizeOverflowMessage,
} from "./wire.ts";
import { clearFileCache, uploadImages } from "./files.ts";

function emptyUsage(): Usage {
	return {
		input: 0,
		output: 0,
		cacheRead: 0,
		cacheWrite: 0,
		totalTokens: 0,
		cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
	};
}

function createAssistantMessage(model: Model<Api>): AssistantMessage {
	return {
		role: "assistant",
		content: [],
		api: model.api,
		provider: model.provider,
		model: model.id,
		usage: emptyUsage(),
		stopReason: "pending",
		timestamp: Date.now(),
	};
}

/** `X-Client-ID` from the environment; empty values are treated as unset. */
function configuredClientId(): string | undefined {
	const value = process.env[ENV.clientId];
	return value && value.length > 0 ? value : undefined;
}

function requestHeaders(apiKey: string, options: SimpleStreamOptions | undefined): Record<string, string> {
	const clientId = configuredClientId();
	return gigaChatHeaders({
		apiKey,
		extra: {
			"Content-Type": "application/json",
			Accept: "text/event-stream",
			"Cache-Control": "no-store",
		},
		...(options?.sessionId ? { sessionId: options.sessionId } : {}),
		...(clientId ? { clientId } : {}),
		...(options?.headers ? { overrides: options.headers } : {}),
	});
}

function recordHeaders(headers: Headers): Record<string, string> {
	const record: Record<string, string> = {};
	headers.forEach((value, name) => {
		record[name] = value;
	});
	return record;
}

async function describeHttpError(response: Response): Promise<string> {
	let body = "";
	try {
		body = await response.text();
	} catch {
		// Ignore body read failures; the status still explains the problem.
	}
	const detail = extractErrorMessage(body);
	const status = `${response.status} ${response.statusText || ""}`.trim();

	if (response.status === 401 || response.status === 403) {
		return `GigaChat rejected the access token (${status})${
			detail ? `: ${detail}` : ""
		}. The token may have expired; run /login gigachat again or set ${ENV.credentials}.`;
	}
	if (response.status === 429) {
		return `Too many requests to GigaChat (${status})${detail ? `: ${detail}` : ""}`;
	}
	if (response.status === 413) {
		return `GigaChat request is too large (413)${detail ? `: ${detail}` : ""}`;
	}
	return normalizeOverflowMessage(`GigaChat request failed (${status})${detail ? `: ${detail}` : ""}`);
}

function applyUsage(model: Model<Api>, output: AssistantMessage, usage: NonNullable<GigaChatChunk["usage"]>): void {
	const input = usage.prompt_tokens ?? 0;
	const outputTokens = usage.completion_tokens ?? 0;
	const cacheRead = usage.precached_prompt_tokens ?? 0;
	const totalTokens = usage.total_tokens ?? input + outputTokens;
	const next: Usage = {
		input,
		output: outputTokens,
		cacheRead,
		cacheWrite: 0,
		totalTokens,
		cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
	};
	next.cost = calculateCost(model, next);
	output.usage = next;

	// Обновляем статус с процентами использования токенов
	updateTokenUsageStatus(model, next);
}

interface PendingToolCall {
	block: ToolCall;
	name: string;
	argumentsText: string;
	argumentsObject?: Record<string, unknown>;
	functionsStateId?: string;
	started: boolean;
}

function toArgumentsObject(value: unknown): Record<string, unknown> | undefined {
	if (!value || typeof value !== "object" || Array.isArray(value)) return undefined;
	return value as Record<string, unknown>;
}

/** One GigaChat stream handler; shared by SSE events and the JSON fallback. */
function createChunkHandler(state: {
	model: Model<Api>;
	output: AssistantMessage;
	stream: AssistantMessageEventStream;
}) {
	const { model, output, stream } = state;
	const blocks = output.content;
	let textBlock: TextContent | undefined;
	let pendingToolCall: PendingToolCall | undefined;
	let sawFinishReason = false;

	const contentIndex = (block: AssistantMessage["content"][number]): number => blocks.indexOf(block);

	const ensureTextBlock = (): TextContent => {
		if (!textBlock) {
			textBlock = { type: "text", text: "" };
			blocks.push(textBlock);
			stream.push({ type: "text_start", contentIndex: contentIndex(textBlock), partial: output });
		}
		return textBlock;
	};

	const ensureToolCall = (delta: GigaChatFunctionCallDelta, functionsStateId?: string): PendingToolCall => {
		if (!pendingToolCall) {
			const block: ToolCall = {
				type: "toolCall",
				id: `gigachat-call-${crypto.randomUUID()}`,
				name: delta.name ?? "",
				arguments: {},
			};
			pendingToolCall = { block, name: delta.name ?? "", argumentsText: "", started: false, functionsStateId };
			blocks.push(block);
		}
		const pending = pendingToolCall;
		if (delta.name) pending.name = delta.name;
		if (functionsStateId) pending.functionsStateId = functionsStateId;
		if (delta.arguments !== undefined) {
			const asObject = toArgumentsObject(delta.arguments);
			if (asObject) {
				pending.argumentsObject = asObject;
				pending.argumentsText = JSON.stringify(asObject);
			} else if (typeof delta.arguments === "string") {
				pending.argumentsText += delta.arguments;
			}
		}
		pending.block.name = pending.name;
		if (!pending.started) {
			pending.started = true;
			stream.push({ type: "toolcall_start", contentIndex: contentIndex(pending.block), partial: output });
		}
		return pending;
	};

	const finishToolCall = (): void => {
		if (!pendingToolCall) return;
		const pending = pendingToolCall;
		pendingToolCall = undefined;

		let argumentsValue: JsonObject | undefined = pending.argumentsObject as JsonObject | undefined;
		let argumentsText = pending.argumentsText;
		if (!argumentsValue) {
			const parsed = parseToolCallArguments(argumentsText.length > 0 ? argumentsText : "{}");
			argumentsValue = parsed.arguments;
			if (parsed.argumentsError) pending.block.argumentsError = parsed.argumentsError;
			argumentsText = JSON.stringify(argumentsValue);
		}
		pending.block.arguments = argumentsValue;
		if (pending.functionsStateId) {
			pending.block.thoughtSignature = encodeToolSignature(pending.functionsStateId);
		}
		stream.push({
			type: "toolcall_delta",
			contentIndex: contentIndex(pending.block),
			delta: argumentsText,
			partial: output,
		});
		stream.push({
			type: "toolcall_end",
			contentIndex: contentIndex(pending.block),
			toolCall: pending.block,
			partial: output,
		});
	};

	const finishText = (): void => {
		if (!textBlock) return;
		stream.push({
			type: "text_end",
			contentIndex: contentIndex(textBlock),
			content: textBlock.text,
			partial: output,
		});
		textBlock = undefined;
	};

	return {
		/** Feed one parsed GigaChat response fragment. */
		handle(chunk: GigaChatChunk): void {
			if (typeof chunk.model === "string" && chunk.model.length > 0 && chunk.model !== model.id) {
				output.responseModel ??= chunk.model;
			}
			if (chunk.usage) applyUsage(model, output, chunk.usage);

			const choice = Array.isArray(chunk.choices) ? chunk.choices[0] : undefined;
			if (!choice) return;

			if (choice.finish_reason) {
				output.rawStopReason = choice.finish_reason;
				const mapped = mapFinishReason(choice.finish_reason);
				output.stopReason = mapped.stopReason;
				if (mapped.errorMessage) output.errorMessage = mapped.errorMessage;
				sawFinishReason = true;
			}

			const payload = choice.delta ?? choice.message;
			if (payload) {
				if (typeof payload.content === "string" && payload.content.length > 0) {
					const block = ensureTextBlock();
					block.text += payload.content;
					stream.push({
						type: "text_delta",
						contentIndex: contentIndex(block),
						delta: payload.content,
						partial: output,
					});
				}
				if (payload.function_call) {
					finishText();
					ensureToolCall(payload.function_call, payload.functions_state_id);
				}
			}

			if (choice.finish_reason) finishToolCall();
		},
		finalize(): void {
			finishToolCall();
			finishText();
			const hasToolCall = blocks.some((block) => block.type === "toolCall");
			if (!sawFinishReason || output.stopReason === "pending") {
				output.stopReason = hasToolCall ? "toolUse" : "stop";
			}
			output.responseModel ??= model.id;
		},
	};
}

function normalizeError(error: unknown, aborted: boolean): string {
	if (aborted) return "Request was aborted";
	if (error instanceof Error && error.name === "TimeoutError") return "GigaChat request timed out";
	const message = error instanceof Error ? error.message : String(error);
	return normalizeOverflowMessage(message);
}

/** Combine the caller's abort signal with the optional request timeout. */
function requestSignal(options: SimpleStreamOptions | undefined): AbortSignal | undefined {
	const signal = options?.signal;
	const timeoutMs = options?.timeoutMs;
	if (!timeoutMs || timeoutMs <= 0) return signal;
	const timeout = AbortSignal.timeout(timeoutMs);
	return signal ? AbortSignal.any([signal, timeout]) : timeout;
}

/** Stream a GigaChat chat completion. Satisfies pi's `ProviderStreams.stream`/`streamSimple`. */
export function streamGigaChat(
	model: Model<Api>,
	context: TranscriptContext,
	options?: SimpleStreamOptions,
): AssistantMessageEventStream {
	const stream = createAssistantMessageEventStream();

	void (async () => {
		const output = createAssistantMessage(model);

		try {
			const apiKey = options?.apiKey;
			if (!apiKey) {
				throw new Error("GigaChat access token is missing. Run /login gigachat or set GIGACHAT_CREDENTIALS.");
			}

			const collapsed = collapseSystemMessages(context);
			const systemPrompt = getCurrentSystemPrompt(context.messages);
			const tools = getCurrentTools(context.messages);

			const signal = requestSignal(options);
			const uploadClientId = configuredClientId();

			// GigaChat takes images as uploaded file ids, not inline blocks, and reads
			// them from the `attachments` array of the message that carried the picture.
			// Every picture therefore travels with its own message and keeps reaching
			// the model on later turns without being uploaded again.
			const uploadImagesInto = async (): Promise<Map<number, readonly string[]>> => {
				const byMessage = new Map<number, readonly string[]>();
				for (const messageIndex of findAttachmentImageIndices(collapsed.messages)) {
					const message = collapsed.messages[messageIndex];
					if (!message) continue;
					const images = extractImages(message.content);
					if (images.length === 0) continue;
					byMessage.set(
						messageIndex,
						await uploadImages(images, {
							baseUrl: model.baseUrl,
							apiKey,
							...(options?.fetch ? { fetchImpl: options.fetch } : {}),
							...(signal ? { signal } : {}),
							...(options?.sessionId ? { sessionId: options.sessionId } : {}),
							...(uploadClientId ? { clientId: uploadClientId } : {}),
						}),
					);
				}
				return byMessage;
			};

			let imageAttachments = await uploadImagesInto();

			const buildPayload = async (): Promise<unknown> => {
				const basePayload = buildRequest({
					model: model.id,
					systemPrompt,
					messages: collapsed.messages,
					tools,
					maxTokens: options?.maxTokens ?? model.maxTokens,
					temperature: options?.temperature,
					toolChoice: options?.toolChoice,
					samplingParams: options?.samplingParams,
					stream: true,
					...(imageAttachments.size > 0 ? { imageAttachments } : {}),
				});

				const replaced = await options?.onPayload?.(basePayload, model);
				return replaced === undefined ? basePayload : replaced;
			};

			let payload = await buildPayload();

			const fetchImpl = options?.fetch ?? globalThis.fetch;
			const url = `${model.baseUrl.replace(/\/+$/, "")}/chat/completions`;
			const send = async (): Promise<Response> => {
				try {
					return await fetchImpl(
						url,
						withGigaChatTrust({
							method: "POST",
							headers: requestHeaders(apiKey, options),
							body: JSON.stringify(payload),
							...(signal ? { signal } : {}),
						}),
					);
				} catch (error) {
					if (isTlsTrustError(error)) {
						throw new Error(
							`GigaChat request failed during the TLS handshake (${url}). The endpoint uses the Russian Trusted CA; this provider ships it in certs/. If the file is missing, reinstall the package or point ${ENV.caBundle} at a copy of the certificate.`,
							{ cause: error },
						);
					}
					throw error;
				}
			};

			let response = await send();

			// GigaChat answers 422 when it cannot use an attachment id, which happens
			// once the service has dropped a file we still had cached. Upload again and
			// retry the turn once instead of failing with an opaque "invalid params".
			if (response.status === 422 && imageAttachments.size > 0) {
				await response.body?.cancel();
				clearFileCache();
				imageAttachments = await uploadImagesInto();
				payload = await buildPayload();
				response = await send();
			}

			await options?.onResponse?.({ status: response.status, headers: recordHeaders(response.headers) }, model);

			const requestId = response.headers.get('x-request-id') ?? '';
			emitTrace({
				kind: 'http_response',
				requestId,
				attempt: 1,
				ts: Date.now(),
				payload: { status: response.status, ok: response.ok, headers: recordHeaders(response.headers) },
			});

			if (!response.ok) throw new Error(await describeHttpError(response));
			if (!response.body) throw new Error("GigaChat returned an empty response body.");

			stream.push({ type: "start", partial: output });

			const handler = createChunkHandler({ model, output, stream });
			const contentType = response.headers.get("content-type")?.split(";", 1)[0]?.trim().toLowerCase() ?? "";

			if (contentType === "text/event-stream") {
				for await (const data of iterateSseData(response.body)) {
					if (data === "[DONE]") break;
					let chunk: GigaChatChunk;
					try {
						chunk = JSON.parse(data) as GigaChatChunk;
					} catch {
						continue; // Ignore malformed keep-alive or truncated fragments.
					}
					await options?.onProviderStreamEvent?.(chunk, model);
					handler.handle(chunk);
				}
			} else {
				// Some proxies answer with a single JSON document even when streaming was requested.
				const body = await response.text();
				let chunk: GigaChatChunk;
				try {
					chunk = JSON.parse(body) as GigaChatChunk;
				} catch {
					throw new Error("GigaChat returned invalid JSON in its chat response.");
				}
				emitTrace({
					kind: 'sse_chunk',
					requestId: response.headers.get('x-request-id') ?? '',
					attempt: 1,
					ts: Date.now(),
					payload: chunk,
				});
				await options?.onProviderStreamEvent?.(chunk, model);
				handler.handle(chunk);
			}

			options?.signal?.throwIfAborted();
			handler.finalize();

			if (output.stopReason === "error") {
				throw new Error(output.errorMessage ?? "GigaChat returned an error stop reason.");
			}

			stream.push({
				type: "done",
				reason: output.stopReason === "length" || output.stopReason === "toolUse" ? output.stopReason : "stop",
				message: output,
			});
			stream.end();
		} catch (error) {
			const aborted = options?.signal?.aborted === true;
			output.stopReason = aborted ? "aborted" : "error";
			output.errorMessage = normalizeError(error, aborted);
			stream.push({ type: "error", reason: output.stopReason, error: output });
			stream.end();
		}
	})();

	return stream;
}

/** Provider stream bundle for `createProvider({ api })`. */
export const gigaChatStreams = {
	stream: streamGigaChat,
	streamSimple: streamGigaChat,
};