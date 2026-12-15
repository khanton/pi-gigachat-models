/**
 * End-to-end tests for the GigaChat chat stream, using a stubbed fetch.
 */

import assert from "node:assert/strict";
import test from "node:test";

import { normalizeContext, type AssistantMessageEvent, type Message, type Tool } from "@earendil-works/pi-ai";

import { clearFileCache } from "../src/files.ts";
import { buildModel } from "../src/models.ts";
import { streamGigaChat } from "../src/stream.ts";
import { decodeFunctionsStateId } from "../src/wire.ts";

const MODEL = buildModel(
	{ id: "GigaChat-2-Max", name: "GigaChat 2 Max", contextWindow: 128_000, maxTokens: 8_192 },
	"https://api.example/v1",
);

function sseResponse(chunks: string[]): Response {
	const encoder = new TextEncoder();
	const body = new ReadableStream<Uint8Array>({
		start(controller) {
			for (const chunk of chunks) controller.enqueue(encoder.encode(chunk));
			controller.close();
		},
	});
	return new Response(body, { status: 200, headers: { "Content-Type": "text/event-stream" } });
}

function captureFetch(response: Response): { fetchImpl: typeof globalThis.fetch; requests: RequestInit[] } {
	const requests: RequestInit[] = [];
	const fetchImpl = (async (_url: string | URL | Request, init?: RequestInit) => {
		requests.push(init ?? {});
		return response;
	}) as unknown as typeof globalThis.fetch;
	return { fetchImpl, requests };
}

test("streams text, usage and the response model", async () => {
	const { fetchImpl, requests } = captureFetch(
		sseResponse([
			'data: {"choices":[{"delta":{"content":"\u041f\u0440\u0438\u0432\u0435\u0442","role":"assistant"},"index":0}],"model":"GigaChat-2-Max:2.0.28.2"}\n\n',
			'data: {"choices":[{"delta":{"content":"!"},"index":0}]}\n\n',
			'data: {"choices":[{"delta":{"content":""},"index":0,"finish_reason":"stop"}],"usage":{"prompt_tokens":5,"completion_tokens":2,"total_tokens":7,"precached_prompt_tokens":1}}\n\n',
			"data: [DONE]\n\n",
		]),
	);

	const context = normalizeContext({
		systemPrompt: "You are helpful.",
		messages: [{ role: "user", content: "Say hi", timestamp: Date.now() }],
	});

	const stream = streamGigaChat(MODEL, context, { apiKey: "token", fetch: fetchImpl });
	const events: AssistantMessageEvent[] = [];
	for await (const event of stream) events.push(event);
	const message = await stream.result();

	assert.equal(message.stopReason, "stop");
	assert.equal(message.responseModel, "GigaChat-2-Max:2.0.28.2");
	assert.deepEqual(
		message.content.map((block) => (block.type === "text" ? block.text : block.type)),
		["\u041f\u0440\u0438\u0432\u0435\u0442!"],
	);
	assert.equal(message.usage.input, 5);
	assert.equal(message.usage.output, 2);
	assert.equal(message.usage.cacheRead, 1);
	assert.equal(message.usage.totalTokens, 7);
	assert.ok(events.some((event) => event.type === "text_start"));
	assert.ok(events.some((event) => event.type === "text_end"));

	const body = JSON.parse(String(requests[0]?.body)) as Record<string, unknown>;
	assert.equal(body.model, "GigaChat-2-Max");
	assert.equal(body.stream, true);
	assert.equal(body.max_tokens, 8_192);
	assert.deepEqual(body.messages, [
		{ role: "system", content: "You are helpful." },
		{ role: "user", content: "Say hi" },
	]);
	const headers = new Headers(requests[0]?.headers);
	assert.equal(headers.get("authorization"), "Bearer token");
});

test("recognizes mixed-case SSE content types", async () => {
	const fetchImpl = (async () => new Response(
		new TextEncoder().encode('data: {"choices":[{"delta":{"content":"ok"},"index":0,"finish_reason":"stop"}]}\n\ndata: [DONE]\n\n'),
		{ status: 200, headers: { "Content-Type": "Text/Event-Stream; charset=utf-8" } },
	)) as unknown as typeof globalThis.fetch;
	const context = normalizeContext({ messages: [{ role: "user", content: "hi", timestamp: Date.now() }] });
	const message = await streamGigaChat(MODEL, context, { apiKey: "token", fetch: fetchImpl }).result();
	assert.equal(message.stopReason, "stop");
	assert.deepEqual(message.content, [{ type: "text", text: "ok" }]);
});

test("uses the requested model ID when the response omits its model", async () => {
	const { fetchImpl } = captureFetch(sseResponse([
		'data: {"choices":[{"delta":{"content":"ok"},"index":0,"finish_reason":"stop"}]}\n\n',
		"data: [DONE]\n\n",
	]));
	const context = normalizeContext({ messages: [{ role: "user", content: "hi", timestamp: Date.now() }] });
	const message = await streamGigaChat(MODEL, context, { apiKey: "token", fetch: fetchImpl }).result();
	assert.equal(message.responseModel, MODEL.id);
});

test("handles non-SSE JSON chat responses", async () => {
	const fetchImpl = (async () => new Response(JSON.stringify({
		choices: [{ message: { role: "assistant", content: "proxy response" }, finish_reason: "stop" }],
	}), { status: 200, headers: { "Content-Type": "application/json; profile=text/event-stream" } })) as unknown as typeof globalThis.fetch;
	const context = normalizeContext({ messages: [{ role: "user", content: "hi", timestamp: Date.now() }] });
	const message = await streamGigaChat(MODEL, context, { apiKey: "token", fetch: fetchImpl }).result();
	assert.equal(message.stopReason, "stop");
	assert.deepEqual(message.content, [{ type: "text", text: "proxy response" }]);
});

test("ignores malformed SSE JSON and continues processing later events", async () => {
	const { fetchImpl } = captureFetch(sseResponse([
		"data: {not valid json}\n\n",
		'data: {"choices":[{"delta":{"content":"ok"},"index":0}] }\n\n',
		"data: [DONE]\n\n",
	]));
	const context = normalizeContext({ messages: [{ role: "user", content: "hi", timestamp: Date.now() }] });
	const message = await streamGigaChat(MODEL, context, { apiKey: "token", fetch: fetchImpl }).result();

	assert.equal(message.stopReason, "stop");
	assert.deepEqual(message.content, [{ type: "text", text: "ok" }]);
});

test("streams function calls with arguments and the functions_state_id", async () => {
	const { fetchImpl, requests } = captureFetch(
		sseResponse([
			'data: {"choices":[{"delta":{"content":"","function_call":{"name":"read","arguments":{"path":"a.txt"}},"functions_state_id":"3e17f506-7a17-4fef-88d9-28109f1bb3a2"},"index":0,"finish_reason":"function_call"}],"usage":{"prompt_tokens":10,"completion_tokens":5,"total_tokens":15}}\n\n',
			"data: [DONE]\n\n",
		]),
	);

	const tool: Tool = { name: "read", description: "Read a file", parameters: { type: "object" } };
	const context = normalizeContext({
		systemPrompt: "You are helpful.",
		messages: [{ role: "user", content: "Read a.txt", timestamp: Date.now() }],
		tools: [tool],
	});

	const stream = streamGigaChat(MODEL, context, { apiKey: "token", fetch: fetchImpl });
	const events: AssistantMessageEvent[] = [];
	for await (const event of stream) events.push(event);
	const message = await stream.result();

	assert.equal(message.stopReason, "toolUse");
	const toolCall = message.content.find((block) => block.type === "toolCall");
	assert.ok(toolCall && toolCall.type === "toolCall");
	assert.equal(toolCall.name, "read");
	assert.deepEqual(toolCall.arguments, { path: "a.txt" });
	assert.equal(decodeFunctionsStateId(toolCall.thoughtSignature), "3e17f506-7a17-4fef-88d9-28109f1bb3a2");
	assert.ok(events.some((event) => event.type === "toolcall_start"));
	assert.ok(events.some((event) => event.type === "toolcall_end"));

	const body = JSON.parse(String(requests[0]?.body)) as Record<string, unknown>;
	assert.equal(body.function_call, "auto");
	assert.deepEqual(body.functions, [{ name: "read", description: "Read a file", parameters: { type: "object" } }]);
});

test("reports malformed JSON from a non-SSE chat response clearly", async () => {
	const fetchImpl = (async () => new Response("{invalid", { status: 200, headers: { "Content-Type": "application/json" } })) as unknown as typeof globalThis.fetch;
	const context = normalizeContext({ messages: [{ role: "user", content: "hi", timestamp: Date.now() }] });
	const message = await streamGigaChat(MODEL, context, { apiKey: "token", fetch: fetchImpl }).result();
	assert.equal(message.stopReason, "error");
	assert.match(message.errorMessage ?? "", /GigaChat returned invalid JSON in its chat response/);
});

test("reports a successful response with no body as an error", async () => {
	const fetchImpl = (async () => new Response(null, { status: 200 })) as unknown as typeof globalThis.fetch;
	const context = normalizeContext({ messages: [{ role: "user", content: "hi", timestamp: Date.now() }] });
	const message = await streamGigaChat(MODEL, context, { apiKey: "token", fetch: fetchImpl }).result();
	assert.equal(message.stopReason, "error");
	assert.match(message.errorMessage ?? "", /GigaChat returned an empty response body/);
});

test("falls back to empty arguments for malformed function-call JSON", async () => {
	const { fetchImpl } = captureFetch(sseResponse([
		'data: {"choices":[{"delta":{"function_call":{"name":"read","arguments":"{invalid"}},"index":0,"finish_reason":"function_call"}]}\n\n',
		"data: [DONE]\n\n",
	]));
	const context = normalizeContext({ messages: [{ role: "user", content: "hi", timestamp: Date.now() }] });
	const message = await streamGigaChat(MODEL, context, { apiKey: "token", fetch: fetchImpl }).result();
	assert.equal(message.stopReason, "toolUse");
	const toolCall = message.content.find((block) => block.type === "toolCall");
	assert.ok(toolCall && toolCall.type === "toolCall");
	assert.deepEqual(toolCall.arguments, {});
	assert.ok(toolCall.argumentsError);
});

test("normalizes primitive numeric tool arguments to an empty object", async () => {
	const { fetchImpl } = captureFetch(sseResponse([
		'data: {"choices":[{"delta":{"function_call":{"name":"read","arguments":42}},"index":0,"finish_reason":"function_call"}]}\n\n',
		"data: [DONE]\n\n",
	]));
	const context = normalizeContext({ messages: [{ role: "user", content: "hi", timestamp: Date.now() }] });
	const message = await streamGigaChat(MODEL, context, { apiKey: "token", fetch: fetchImpl }).result();
	const toolCall = message.content.find((block) => block.type === "toolCall");
	assert.ok(toolCall && toolCall.type === "toolCall");
	assert.deepEqual(toolCall.arguments, {});
});

test("surfaces function-call finish errors as stream errors", async () => {
	const { fetchImpl } = captureFetch(sseResponse([
		'data: {"choices":[{"delta":{},"index":0,"finish_reason":"function_call_error"}]}\n\n',
		"data: [DONE]\n\n",
	]));
	const context = normalizeContext({ messages: [{ role: "user", content: "hi", timestamp: Date.now() }] });
	const message = await streamGigaChat(MODEL, context, { apiKey: "token", fetch: fetchImpl }).result();
	assert.equal(message.stopReason, "error");
	assert.match(message.errorMessage ?? "", /invalid arguments for a function call/);
});

test("reports rate limiting as a retryable chat error", async () => {
	const fetchImpl = (async () => new Response("quota exceeded", { status: 429, statusText: "Too Many Requests" })) as unknown as typeof globalThis.fetch;
	const context = normalizeContext({ messages: [{ role: "user", content: "hi", timestamp: Date.now() }] });
	let responseStatus = 0;
	const message = await streamGigaChat(MODEL, context, {
		apiKey: "token",
		fetch: fetchImpl,
		onResponse: (response) => { responseStatus = response.status; },
	}).result();
	assert.equal(responseStatus, 429);
	assert.equal(message.stopReason, "error");
	assert.match(message.errorMessage ?? "", /Too many requests to GigaChat \(429 Too Many Requests\)/);
});

test("surfaces HTTP failures as error events", async () => {
	const fetchImpl = (async () =>
		new Response(JSON.stringify({ message: "Token is expired" }), {
			status: 401,
			statusText: "Unauthorized",
			headers: { "Content-Type": "application/json" },
		})) as unknown as typeof globalThis.fetch;

	const context = normalizeContext({ messages: [{ role: "user", content: "hi", timestamp: Date.now() }] });
	const stream = streamGigaChat(MODEL, context, { apiKey: "token", fetch: fetchImpl });
	const events: AssistantMessageEvent[] = [];
	for await (const event of stream) events.push(event);
	const message = await stream.result();

	assert.equal(message.stopReason, "error");
	assert.match(message.errorMessage ?? "", /401 Unauthorized/);
	assert.match(message.errorMessage ?? "", /Token is expired/);
	assert.match(message.errorMessage ?? "", /\/login gigachat/);
});

test("passes normalized response headers to onResponse", async () => {
	const { fetchImpl } = captureFetch(sseResponse(["data: [DONE]\n\n"]));
	const context = normalizeContext({ messages: [{ role: "user", content: "hi", timestamp: Date.now() }] });
	let receivedHeaders: Record<string, string> | undefined;
	await streamGigaChat(MODEL, context, {
		apiKey: "token",
		fetch: fetchImpl,
		onResponse: (response) => { receivedHeaders = response.headers; },
	}).result();
	assert.equal(receivedHeaders?.["content-type"], "text/event-stream");
});

test("defaults to stop when the final assistant chunk omits a finish reason", async () => {
	const { fetchImpl } = captureFetch(sseResponse([
		'data: {"choices":[{"delta":{"content":"complete"},"index":0}]}\n\n',
		"data: [DONE]\n\n",
	]));
	const context = normalizeContext({ messages: [{ role: "user", content: "hi", timestamp: Date.now() }] });
	const message = await streamGigaChat(MODEL, context, { apiKey: "token", fetch: fetchImpl }).result();
	assert.equal(message.stopReason, "stop");
	assert.deepEqual(message.content, [{ type: "text", text: "complete" }]);
});

test("delivers each parsed SSE chunk to onProviderStreamEvent", async () => {
	const { fetchImpl } = captureFetch(sseResponse([
		'data: {"choices":[{"delta":{"content":"ok"},"index":0,"finish_reason":"stop"}]}\n\n',
		"data: [DONE]\n\n",
	]));
	const context = normalizeContext({ messages: [{ role: "user", content: "hi", timestamp: Date.now() }] });
	const observed: unknown[] = [];
	await streamGigaChat(MODEL, context, {
		apiKey: "token",
		fetch: fetchImpl,
		onProviderStreamEvent: (chunk) => { observed.push(chunk); },
	}).result();
	assert.equal(observed.length, 1);
	assert.deepEqual((observed[0] as { choices: unknown[] }).choices.length, 1);
});

test("preserves length finish reason in the stream result", async () => {
	const { fetchImpl } = captureFetch(sseResponse([
		'data: {"choices":[{"delta":{"content":"truncated"},"index":0,"finish_reason":"length"}]}\n\n',
		"data: [DONE]\n\n",
	]));
	const context = normalizeContext({ messages: [{ role: "user", content: "hi", timestamp: Date.now() }] });
	const message = await streamGigaChat(MODEL, context, { apiKey: "token", fetch: fetchImpl }).result();
	assert.equal(message.stopReason, "length");
	assert.equal(message.rawStopReason, "length");
});

test("preserves unknown finish reasons while defaulting stop reason", async () => {
	const { fetchImpl } = captureFetch(sseResponse([
		'data: {"choices":[{"delta":{"content":"ok"},"index":0,"finish_reason":"future_reason"}]}\n\n',
		"data: [DONE]\n\n",
	]));
	const context = normalizeContext({ messages: [{ role: "user", content: "hi", timestamp: Date.now() }] });
	const message = await streamGigaChat(MODEL, context, { apiKey: "token", fetch: fetchImpl }).result();
	assert.equal(message.stopReason, "stop");
	assert.equal(message.rawStopReason, "future_reason");
});

test("adds the Russian Trusted CA hint for TLS failures", async () => {
	const fetchImpl = (async () => {
		throw new Error("fetch failed", { cause: new Error("self-signed certificate in certificate chain") });
	}) as unknown as typeof globalThis.fetch;
	const context = normalizeContext({ messages: [{ role: "user", content: "hi", timestamp: Date.now() }] });
	const message = await streamGigaChat(MODEL, context, { apiKey: "token", fetch: fetchImpl }).result();
	assert.equal(message.stopReason, "error");
	assert.match(message.errorMessage ?? "", /TLS handshake/);
	assert.match(message.errorMessage ?? "", /Russian Trusted CA/);
	assert.match(message.errorMessage ?? "", /GIGACHAT_CA_BUNDLE/);
});

test("ignores malformed choices and continues streaming", async () => {
	const { fetchImpl } = captureFetch(sseResponse([
		'data: {"choices":"unexpected"}\n\n',
		'data: {"choices":[{"delta":{"content":"ok"},"index":0,"finish_reason":"stop"}]}\n\n',
		"data: [DONE]\n\n",
	]));
	const context = normalizeContext({ messages: [{ role: "user", content: "hi", timestamp: Date.now() }] });
	const message = await streamGigaChat(MODEL, context, { apiKey: "token", fetch: fetchImpl }).result();
	assert.equal(message.stopReason, "stop");
	assert.deepEqual(message.content, [{ type: "text", text: "ok" }]);
});

test("passes a timeout signal to fetch when timeoutMs is positive", async () => {
	let receivedSignal: AbortSignal | null | undefined;
	const fetchImpl = (async (_url: string | URL | Request, init?: RequestInit) => {
		receivedSignal = init?.signal;
		return sseResponse(["data: [DONE]\n\n"]);
	}) as unknown as typeof globalThis.fetch;
	const context = normalizeContext({ messages: [{ role: "user", content: "hi", timestamp: Date.now() }] });
	await streamGigaChat(MODEL, context, { apiKey: "token", fetch: fetchImpl, timeoutMs: 1_000 }).result();
	assert.ok(receivedSignal instanceof AbortSignal);
});

test("combines caller abort with request timeout", async () => {
	const controller = new AbortController();
	let fetchSignal: AbortSignal | null | undefined;
	const fetchImpl = (async (_url: string | URL | Request, init?: RequestInit) => {
		fetchSignal = init?.signal;
		controller.abort();
		throw fetchSignal?.reason;
	}) as unknown as typeof globalThis.fetch;
	const context = normalizeContext({ messages: [{ role: "user", content: "hi", timestamp: Date.now() }] });
	const message = await streamGigaChat(MODEL, context, {
		apiKey: "token",
		fetch: fetchImpl,
		timeoutMs: 1_000,
		signal: controller.signal,
	}).result();
	assert.ok(fetchSignal instanceof AbortSignal);
	assert.notEqual(fetchSignal, controller.signal);
	assert.equal(message.stopReason, "aborted");
});

test("retains HTTP status when response body reading fails", async () => {
	const response = new Response(null, { status: 503, statusText: "Service Unavailable" });
	response.text = async () => { throw new Error("body stream failed"); };
	const fetchImpl = (async () => response) as unknown as typeof globalThis.fetch;
	const context = normalizeContext({ messages: [{ role: "user", content: "hi", timestamp: Date.now() }] });
	const message = await streamGigaChat(MODEL, context, { apiKey: "token", fetch: fetchImpl }).result();
	assert.equal(message.stopReason, "error");
	assert.match(message.errorMessage ?? "", /GigaChat request failed \(503 Service Unavailable\)/);
});

test("normalizes fetch timeout errors", async () => {
	const fetchImpl = (async () => { throw new DOMException("timed out", "TimeoutError"); }) as unknown as typeof globalThis.fetch;
	const context = normalizeContext({ messages: [{ role: "user", content: "hi", timestamp: Date.now() }] });
	const message = await streamGigaChat(MODEL, context, { apiKey: "token", fetch: fetchImpl, timeoutMs: 10 }).result();
	assert.equal(message.stopReason, "error");
	assert.match(message.errorMessage ?? "", /GigaChat request timed out/);
});

test("reports aborted requests", async () => {
	const controller = new AbortController();
	controller.abort();
	const fetchImpl = (async () => {
		throw new DOMException("The operation was aborted.", "AbortError");
	}) as unknown as typeof globalThis.fetch;

	const context = normalizeContext({ messages: [{ role: "user", content: "hi", timestamp: Date.now() }] });
	const stream = streamGigaChat(MODEL, context, { apiKey: "token", fetch: fetchImpl, signal: controller.signal });
	const message = await stream.result();

	assert.equal(message.stopReason, "aborted");
});

function captureFancyFooter(): { text: () => string; restore: () => void } {
	const globalWithPi = globalThis as typeof globalThis & {
		pi?: { fancyFooter?: { setLeft?: (text: string) => void } };
	};
	const previousPi = globalWithPi.pi;
	let footerText = "";
	globalWithPi.pi = { fancyFooter: { setLeft: (text) => { footerText = text; } } };
	return { text: () => footerText, restore: () => { globalWithPi.pi = previousPi; } };
}

async function streamUsage(model: typeof MODEL, usage: Record<string, number>) {
	const chunk = `data: {"choices":[{"delta":{"content":"ok"},"index":0,"finish_reason":"stop"}],"usage":${JSON.stringify(usage)}}\n\n`;
	const { fetchImpl } = captureFetch(sseResponse([chunk, "data: [DONE]\n\n"]));
	const context = normalizeContext({ messages: [{ role: "user", content: "hi", timestamp: Date.now() }] });
	const footer = captureFancyFooter();
	try {
		const message = await streamGigaChat(model, context, { apiKey: "token", fetch: fetchImpl }).result();
		return { footerText: footer.text(), message };
	} finally {
		footer.restore();
	}
}

test("reports usage percentages through the fancy footer", async () => {
	const { footerText } = await streamUsage(MODEL, { prompt_tokens: 25_000, completion_tokens: 25_000, total_tokens: 50_000 });
	assert.match(footerText, /^Tokens: \d+% in \/ \d+% out \/ \d+% total$/);
});

test("reports input and total shares against the context window", async () => {
	const { footerText, message } = await streamUsage(MODEL, {
		prompt_tokens: 100_000,
		completion_tokens: 4_096,
		total_tokens: 104_096,
	});
	assert.equal(footerText, "Tokens: 78% in / 50% out / 81% total");
	assert.equal(message.usage.input, 100_000);
	assert.equal(message.usage.output, 4_096);
	assert.equal(message.usage.totalTokens, 104_096);
});

test("caps usage percentages at 100", async () => {
	const { footerText } = await streamUsage(MODEL, {
		prompt_tokens: 10,
		completion_tokens: 20_000,
		total_tokens: 20_010,
	});
	assert.equal(footerText, "Tokens: 0% in / 100% out / 15% total");
});

test("omits only the percentages without a limit", async () => {
	const model = buildModel({ id: "GigaChat-2-Max", name: "GigaChat 2 Max", contextWindow: 128_000, maxTokens: 0 }, MODEL.baseUrl);
	const { footerText, message } = await streamUsage(model, {
		prompt_tokens: 100_000,
		completion_tokens: 4_096,
		total_tokens: 104_096,
	});
	assert.equal(footerText, "Tokens: 78% in / 81% total");
	assert.equal(message.usage.input, 100_000);
	assert.equal(message.usage.output, 4_096);
});

test("leaves the footer untouched when no limit is known", async () => {
	const model = buildModel({ id: "GigaChat-2-Max", name: "GigaChat 2 Max", contextWindow: 0, maxTokens: 0 }, MODEL.baseUrl);
	const { footerText } = await streamUsage(model, { prompt_tokens: 10, completion_tokens: 5, total_tokens: 15 });
	assert.equal(footerText, "");
});

test("continues streaming when fancy-footer usage reporting throws", async () => {
	const { fetchImpl } = captureFetch(sseResponse([
		'data: {"choices":[{"delta":{"content":"ok"},"index":0,"finish_reason":"stop"}],"usage":{"prompt_tokens":1,"completion_tokens":1,"total_tokens":2}}\n\n',
		"data: [DONE]\n\n",
	]));
	const context = normalizeContext({ messages: [{ role: "user", content: "hi", timestamp: Date.now() }] });
	const globalWithPi = globalThis as typeof globalThis & {
		pi?: { fancyFooter?: { setLeft?: (text: string) => void } };
	};
	const previousPi = globalWithPi.pi;
	globalWithPi.pi = { fancyFooter: { setLeft: () => { throw new Error("footer unavailable"); } } };
	try {
		const message = await streamGigaChat(MODEL, context, { apiKey: "token", fetch: fetchImpl }).result();
		assert.equal(message.stopReason, "stop");
		assert.deepEqual(message.content, [{ type: "text", text: "ok" }]);
	} finally {
		globalWithPi.pi = previousPi;
	}
});

test("retains usage from chunks without choices", async () => {
	const { fetchImpl } = captureFetch(sseResponse([
		'data: {"usage":{"prompt_tokens":8,"completion_tokens":3,"total_tokens":11}}\n\n',
		"data: [DONE]\n\n",
	]));
	const context = normalizeContext({ messages: [{ role: "user", content: "hi", timestamp: Date.now() }] });
	const message = await streamGigaChat(MODEL, context, { apiKey: "token", fetch: fetchImpl }).result();
	assert.equal(message.stopReason, "stop");
	assert.equal(message.usage.input, 8);
	assert.equal(message.usage.output, 3);
	assert.deepEqual(message.content, []);
});

test("sends payload transformations returned by onPayload", async () => {
	const { fetchImpl, requests } = captureFetch(sseResponse(["data: [DONE]\n\n"]));
	const context = normalizeContext({ messages: [{ role: "user", content: "hi", timestamp: Date.now() }] });
	await streamGigaChat(MODEL, context, {
		apiKey: "token",
		fetch: fetchImpl,
		onPayload: (payload) => ({ ...(payload as Record<string, unknown>), model: "custom-model", temperature: 0.25 }),
	}).result();
	const body = JSON.parse(String(requests[0]?.body)) as Record<string, unknown>;
	assert.equal(body.temperature, 0.25);
	assert.equal(body.model, "custom-model");
});

test("keeps the default payload when onPayload returns void", async () => {
	const { fetchImpl, requests } = captureFetch(sseResponse(["data: [DONE]\n\n"]));
	const context = normalizeContext({ messages: [{ role: "user", content: "hi", timestamp: Date.now() }] });
	await streamGigaChat(MODEL, context, { apiKey: "token", fetch: fetchImpl, onPayload: () => {} }).result();
	const body = JSON.parse(String(requests[0]?.body)) as Record<string, unknown>;
	assert.equal(body.model, MODEL.id);
	assert.equal(body.stream, true);
});

test("normalizes trailing slashes in chat completion URLs", async () => {
	let requestedUrl = "";
	const fetchImpl = (async (url: string | URL | Request) => {
		requestedUrl = String(url);
		return sseResponse(["data: [DONE]\n\n"]);
	}) as unknown as typeof globalThis.fetch;
	const context = normalizeContext({ messages: [{ role: "user", content: "hi", timestamp: Date.now() }] });
	await streamGigaChat({ ...MODEL, baseUrl: "https://api.example/v1///" }, context, { apiKey: "token", fetch: fetchImpl }).result();
	assert.equal(requestedUrl, "https://api.example/v1/chat/completions");
});

test("applies caller header overrides and removes defaults set to null", async () => {
	const { fetchImpl, requests } = captureFetch(sseResponse(["data: [DONE]\\n\\n"]));
	const context = normalizeContext({ messages: [{ role: "user", content: "hi", timestamp: Date.now() }] });
	const stream = streamGigaChat(MODEL, context, {
		apiKey: "token",
		fetch: fetchImpl,
		headers: { authorization: "Bearer replacement", "cache-control": null },
	});
	await stream.result();

	const headers = new Headers(requests[0]?.headers);
	assert.equal(headers.get("authorization"), "Bearer replacement");
	assert.equal(headers.has("cache-control"), false);
});

test("sends tracing headers with the session id from the caller", async () => {
	const { fetchImpl, requests } = captureFetch(sseResponse(["data: [DONE]\n\n"]));
	const context = normalizeContext({ messages: [{ role: "user", content: "hi", timestamp: Date.now() }] });
	await streamGigaChat(MODEL, context, {
		apiKey: "token",
		fetch: fetchImpl,
		sessionId: "session-42",
	}).result();

	const headers = new Headers(requests[0]?.headers);
	assert.match(String(headers.get("x-request-id")), /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i);
	assert.equal(headers.get("x-session-id"), "session-42");
	assert.equal(headers.get("x-client-id"), null);
});

test("generates a fresh request id per chat request", async () => {
	const { fetchImpl, requests } = captureFetch(sseResponse(["data: [DONE]\n\n"]));
	const context = normalizeContext({ messages: [{ role: "user", content: "hi", timestamp: Date.now() }] });
	await streamGigaChat(MODEL, context, { apiKey: "token", fetch: fetchImpl }).result();
	await streamGigaChat(MODEL, context, { apiKey: "token", fetch: fetchImpl }).result();

	const first = new Headers(requests[0]?.headers).get("x-request-id");
	const second = new Headers(requests[1]?.headers).get("x-request-id");
	assert.ok(first && second);
	assert.notEqual(first, second);
	assert.equal(new Headers(requests[0]?.headers).get("x-session-id"), null);
});

test("sends the configured client id from the environment", async (t) => {
	const previous = process.env.GIGACHAT_CLIENT_ID;
	process.env.GIGACHAT_CLIENT_ID = "client-env";
	t.after(() => {
		if (previous === undefined) delete process.env.GIGACHAT_CLIENT_ID;
		else process.env.GIGACHAT_CLIENT_ID = previous;
	});

	const { fetchImpl, requests } = captureFetch(sseResponse(["data: [DONE]\n\n"]));
	const context = normalizeContext({ messages: [{ role: "user", content: "hi", timestamp: Date.now() }] });
	await streamGigaChat(MODEL, context, { apiKey: "token", fetch: fetchImpl }).result();

	assert.equal(new Headers(requests[0]?.headers).get("x-client-id"), "client-env");
});

test("requires an access token", async () => {
	const context = normalizeContext({ messages: [{ role: "user", content: "hi", timestamp: Date.now() }] });
	const message = await streamGigaChat(MODEL, context, {}).result();

	assert.equal(message.stopReason, "error");
	assert.match(message.errorMessage ?? "", /GIGACHAT_CREDENTIALS/);
});
function imageMessage(text: string, data: string): Message {
	return {
		role: "user",
		content: [
			{ type: "text", text },
			{ type: "image", data, mimeType: "image/png" },
		],
		timestamp: Date.now(),
	} as Message;
}

function routedFetch(chat: Response): { fetchImpl: typeof globalThis.fetch; urls: string[]; bodies: unknown[] } {
	const urls: string[] = [];
	const bodies: unknown[] = [];
	const fetchImpl = (async (url: string | URL | Request, init?: RequestInit) => {
		const target = String(url);
		urls.push(target);
		if (target.endsWith("/files")) {
			return new Response(JSON.stringify({ id: "uploaded-1" }), {
				status: 200,
				headers: { "Content-Type": "application/json" },
			});
		}
		bodies.push(JSON.parse(String(init?.body)));
		return chat;
	}) as unknown as typeof globalThis.fetch;
	return { fetchImpl, urls, bodies };
}

test("uploads user images and references them in attachments", async () => {
	clearFileCache();
	const { fetchImpl, urls, bodies } = routedFetch(
		sseResponse([
			'data: {"choices":[{"delta":{"content":"A cat"},"index":0}]}\n\n',
			'data: {"choices":[{"delta":{"content":""},"index":0,"finish_reason":"stop"}]}\n\n',
			"data: [DONE]\n\n",
		]),
	);

	const context = normalizeContext({
		messages: [imageMessage("What is this?", "AAAA")],
	});

	const message = await streamGigaChat(MODEL, context, { apiKey: "token", fetch: fetchImpl }).result();

	assert.equal(message.stopReason, "stop");
	assert.equal(urls[0], "https://api.example/v1/files");
	assert.equal(urls[1], "https://api.example/v1/chat/completions");
	const body = bodies[0] as Record<string, unknown>;
	assert.equal("attachments" in body, false);
	assert.deepEqual(body.messages, [
		{ role: "user", content: "What is this?\n[image attached]", attachments: ["uploaded-1"] },
	]);
});

test("re-sends an earlier picture when a follow-up asks about it", async () => {
	clearFileCache();
	const { fetchImpl, urls, bodies } = routedFetch(
		sseResponse([
			'data: {"choices":[{"delta":{"content":"Three columns"},"index":0}]}\n\n',
			'data: {"choices":[{"delta":{"content":""},"index":0,"finish_reason":"stop"}]}\n\n',
			"data: [DONE]\n\n",
		]),
	);

	const context = normalizeContext({
		messages: [
			imageMessage("What is in this table?", "AAAA"),
			{
				role: "assistant",
				content: [{ type: "text", text: "Three columns." }],
				api: MODEL.api,
				provider: MODEL.provider,
				model: MODEL.id,
				usage: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, totalTokens: 0, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } },
				stopReason: "stop",
				timestamp: Date.now(),
			} as Message,
			{ role: "user", content: "And what is in the third one?", timestamp: Date.now() },
		],
	});

	await streamGigaChat(MODEL, context, { apiKey: "token", fetch: fetchImpl }).result();

	// The upload and the attachments must survive a turn that adds no new image.
	assert.deepEqual(urls, [
		"https://api.example/v1/files",
		"https://api.example/v1/chat/completions",
	]);
	const body = bodies[0] as Record<string, unknown>;
	assert.equal("attachments" in body, false);
	assert.deepEqual(body.messages, [
		{ role: "user", content: "What is in this table?\n[image attached]", attachments: ["uploaded-1"] },
		{ role: "assistant", content: "Three columns." },
		{ role: "user", content: "And what is in the third one?" },
	]);
});

test("uploads a screenshot returned by the read tool", async () => {
	clearFileCache();
	const { fetchImpl, urls, bodies } = routedFetch(
		sseResponse(['data: {"choices":[{"delta":{"content":"ok"},"index":0,"finish_reason":"stop"}]}\n\n', "data: [DONE]\n\n"]),
	);

	const context = normalizeContext({
		messages: [
			{ role: "user", content: "look at shot.png", timestamp: Date.now() },
			{
				role: "assistant",
				content: [{ type: "toolCall", id: "call-1", name: "read", arguments: { path: "shot.png" } }],
				api: MODEL.api,
				provider: MODEL.provider,
				model: MODEL.id,
				usage: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, totalTokens: 0, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } },
				stopReason: "toolUse",
				timestamp: Date.now(),
			} as Message,
			{
				role: "toolResult",
				toolCallId: "call-1",
				toolName: "read",
				content: [{ type: "image", data: "AAAA", mimeType: "image/png" }],
				isError: false,
				timestamp: Date.now(),
			} as Message,
		],
	});

	await streamGigaChat(MODEL, context, { apiKey: "token", fetch: fetchImpl }).result();

	assert.deepEqual(urls, ["https://api.example/v1/files", "https://api.example/v1/chat/completions"]);
	const body = bodies[0] as Record<string, unknown>;
	assert.equal("attachments" in body, false);
	assert.deepEqual((body.messages as unknown[]).at(-1), {
		role: "function",
		content: JSON.stringify({ result: "[image attached]" }),
		name: "read",
		attachments: ["uploaded-1"],
	});
});

test("attaches each picture to its own message", async () => {
	clearFileCache();
	let upload = 0;
	const bodies: Record<string, unknown>[] = [];
	const fetchImpl = (async (url: string | URL | Request, init?: RequestInit) => {
		if (String(url).endsWith("/files")) {
			upload += 1;
			return new Response(JSON.stringify({ id: `uploaded-${upload}` }), {
				status: 200,
				headers: { "Content-Type": "application/json" },
			});
		}
		bodies.push(JSON.parse(String(init?.body)));
		return sseResponse(['data: {"choices":[{"delta":{"content":"ok"},"index":0,"finish_reason":"stop"}]}\n\n', "data: [DONE]\n\n"]);
	}) as unknown as typeof globalThis.fetch;

	const context = normalizeContext({
		messages: [imageMessage("First", "AAAA"), imageMessage("Second", "BBBB")],
	});

	await streamGigaChat(MODEL, context, { apiKey: "token", fetch: fetchImpl }).result();

	assert.deepEqual(bodies[0]?.messages, [
		{ role: "user", content: "First\n[image attached]", attachments: ["uploaded-1"] },
		{ role: "user", content: "Second\n[image attached]", attachments: ["uploaded-2"] },
	]);
});

test("re-uploads and retries once when GigaChat rejects a cached file id", async () => {
	clearFileCache();
	let upload = 0;
	const chatBodies: unknown[] = [];
	const fetchImpl = (async (url: string | URL | Request, init?: RequestInit) => {
		if (String(url).endsWith("/files")) {
			upload += 1;
			return new Response(JSON.stringify({ id: `uploaded-${upload}` }), {
				status: 200,
				headers: { "Content-Type": "application/json" },
			});
		}
		chatBodies.push(JSON.parse(String(init?.body)));
		if (chatBodies.length === 1) {
			// A file the service already dropped: it answers 422, not 403.
			return new Response(JSON.stringify({ status: 422, message: "Invalid params" }), {
				status: 422,
				headers: { "Content-Type": "application/json" },
			});
		}
		return sseResponse(['data: {"choices":[{"delta":{"content":"A mug"},"index":0,"finish_reason":"stop"}]}\n\n', "data: [DONE]\n\n"]);
	}) as unknown as typeof globalThis.fetch;

	const context = normalizeContext({ messages: [imageMessage("What is this?", "AAAA")] });
	const message = await streamGigaChat(MODEL, context, { apiKey: "token", fetch: fetchImpl }).result();

	assert.equal(message.stopReason, "stop");
	assert.equal(upload, 2, "the picture is uploaded again after the rejection");
	assert.deepEqual((chatBodies[1] as { messages: unknown[] }).messages, [
		{ role: "user", content: "What is this?\n[image attached]", attachments: ["uploaded-2"] },
	]);
});

test("skips the upload when the transcript has no images", async () => {
	clearFileCache();
	const { fetchImpl, urls } = routedFetch(
		sseResponse(['data: {"choices":[{"delta":{"content":"ok"},"index":0,"finish_reason":"stop"}]}\n\n', "data: [DONE]\n\n"]),
	);

	const context = normalizeContext({ messages: [{ role: "user", content: "hi", timestamp: Date.now() }] });
	await streamGigaChat(MODEL, context, { apiKey: "token", fetch: fetchImpl }).result();

	assert.deepEqual(urls, ["https://api.example/v1/chat/completions"]);
});

test("forwards the session and client identifiers to the upload", async (t) => {
	const previous = process.env.GIGACHAT_CLIENT_ID;
	process.env.GIGACHAT_CLIENT_ID = "client-upload";
	t.after(() => {
		if (previous === undefined) delete process.env.GIGACHAT_CLIENT_ID;
		else process.env.GIGACHAT_CLIENT_ID = previous;
	});
	clearFileCache();

	const uploadHeaders: Headers[] = [];
	const chatHeaders: Headers[] = [];
	const fetchImpl = (async (url: string | URL | Request, init?: RequestInit) => {
		const target = String(url);
		if (target.endsWith("/files")) {
			uploadHeaders.push(new Headers(init?.headers));
			return new Response(JSON.stringify({ id: "uploaded-1" }), {
				status: 200,
				headers: { "Content-Type": "application/json" },
			});
		}
		chatHeaders.push(new Headers(init?.headers));
		return sseResponse([
			'data: {"choices":[{"delta":{"content":"ok"},"index":0,"finish_reason":"stop"}]}\n\n',
			"data: [DONE]\n\n",
		]);
	}) as unknown as typeof globalThis.fetch;

	const context = normalizeContext({ messages: [imageMessage("see", "AAAA")] });
	await streamGigaChat(MODEL, context, { apiKey: "token", fetch: fetchImpl, sessionId: "session-up" }).result();

	assert.equal(uploadHeaders[0]?.get("x-session-id"), "session-up");
	assert.equal(uploadHeaders[0]?.get("x-client-id"), "client-upload");
	assert.equal(chatHeaders[0]?.get("x-client-id"), "client-upload");
	assert.ok(uploadHeaders[0]?.get("x-request-id"));
});

test("reports an upload failure as a stream error", async () => {
	clearFileCache();
	const fetchImpl = (async (url: string | URL | Request) => {
		if (String(url).endsWith("/files")) {
			return new Response(JSON.stringify({ message: "unsupported" }), {
				status: 415,
				headers: { "Content-Type": "application/json" },
			});
		}
		throw new Error("the chat endpoint must not be reached");
	}) as unknown as typeof globalThis.fetch;

	const context = normalizeContext({ messages: [imageMessage("see", "AAAA")] });
	const message = await streamGigaChat(MODEL, context, { apiKey: "token", fetch: fetchImpl }).result();

	assert.equal(message.stopReason, "error");
	assert.match(String(message.errorMessage), /rejected the image upload \(415/);
});
