/**
 * Tests for the GigaChat wire-format conversion and SSE parsing.
 */

import assert from "node:assert/strict";
import test from "node:test";

import type { Message, Tool } from "@earendil-works/pi-ai";

import {
	buildMessages,
	buildFunctions,
	buildRequest,
	decodeFunctionsStateId,
	encodeToolSignature,
	extractImages,
	findAttachmentImageIndices,
	iterateSseData,
	mapFinishReason,
	normalizeOverflowMessage,
	toFunctionContent,
} from "../src/wire.ts";

function asMessages(messages: unknown[]): Message[] {
	return messages as Message[];
}

const TOOL: Tool = {
	name: "read",
	description: "Read a file from disk",
	parameters: { type: "object", properties: { path: { type: "string" } }, required: ["path"] },
};

test("buildFunctions normalizes nullable JSON Schema types for GigaChat", () => {
	const tool = {
		...TOOL,
		parameters: {
			type: "object",
			properties: {
				exclude: { anyOf: [{ type: "string" }, { type: "array", items: { type: "string" } }] },
				filters: { type: "array", items: { type: ["integer", "null"] } },
				label: { type: "string" },
			},
			required: ["exclude", "filters"],
		},
	} as Tool;

	assert.deepEqual(buildFunctions([tool])[0]?.parameters, {
		type: "object",
		properties: {
			filters: { type: "array", items: { type: "integer" } },
			label: { type: "string" },
		},
		required: ["filters"],
	});
});

test("buildFunctions normalizes nested oneOf unions recursively", () => {
	const tool = {
		...TOOL,
		parameters: {
			type: "object",
			properties: {
				settings: {
					oneOf: [
						{ type: "null" },
						{ type: "object", properties: { label: { type: ["string", "null"] } } },
					],
				},
			},
		},
	} as Tool;
	assert.deepEqual(buildFunctions([tool])[0]?.parameters, {
		type: "object",
		properties: { settings: { type: "object", properties: { label: { type: "string" } } } },
	});
});

test("buildFunctions normalizes nullable-only schema unions deterministically", () => {
	const tool = {
		...TOOL,
		parameters: {
			type: "object",
			properties: {
				value: { oneOf: [{ type: "null" }] },
			},
		},
	} as Tool;
	assert.deepEqual(buildFunctions([tool])[0]?.parameters, {
		type: "object",
		properties: { value: {} },
	});
});

test("buildFunctions preserves boolean JSON Schema values", () => {
	const tool = {
		...TOOL,
		parameters: { type: "object", properties: { enabled: true, disabled: false } },
	} as Tool;
	assert.deepEqual(buildFunctions([tool])[0]?.parameters, {
		type: "object",
		properties: { enabled: true, disabled: false },
	});
});

test("buildMessages puts the prompt first and drops later system messages", () => {
	const messages = buildMessages({
		systemPrompt: "You are a helpful assistant.",
		messages: asMessages([
			{ role: "system", content: "You are a helpful assistant.", timestamp: 1 },
			{ role: "user", content: "Hello", timestamp: 2 },
			{ role: "system", content: "Extra instructions.", timestamp: 3 },
		]),
	});

	assert.deepEqual(messages, [
		{ role: "system", content: "You are a helpful assistant." },
		{ role: "user", content: "Hello" },
	]);
});

test("buildMessages flattens text blocks and marks images as omitted", () => {
	const messages = buildMessages({
		systemPrompt: "",
		messages: asMessages([
			{
				role: "user",
				content: [
					{ type: "text", text: "Look at this" },
					{ type: "image", data: "AAAA", mimeType: "image/png" },
				],
				timestamp: 1,
			},
		]),
	});

	assert.equal(messages.length, 1);
	assert.equal(messages[0]?.role, "user");
	assert.match(messages[0]?.content ?? "", /Look at this/);
	assert.match(messages[0]?.content ?? "", /image omitted/);
});

test("buildMessages expands tool calls into interleaved function messages", () => {
	const signature = encodeToolSignature("6f0b1291-c7f3-43c6-bb2e-9f3efb2dc98e");
	const messages = buildMessages({
		systemPrompt: "System",
		messages: asMessages([
			{ role: "user", content: "Read two files", timestamp: 1 },
			{
				role: "assistant",
				content: [
					{ type: "text", text: "Reading both." },
					{ type: "toolCall", id: "call-1", name: "read", arguments: { path: "a.txt" }, thoughtSignature: signature },
					{ type: "toolCall", id: "call-2", name: "read", arguments: { path: "b.txt" } },
				],
				api: "gigachat-chat",
				provider: "gigachat",
				model: "GigaChat-2-Max",
				usage: {
					input: 0,
					output: 0,
					cacheRead: 0,
					cacheWrite: 0,
					totalTokens: 0,
					cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
				},
				stopReason: "toolUse",
				timestamp: 2,
			},
			{
				role: "toolResult",
				toolCallId: "call-1",
				toolName: "read",
				content: [{ type: "text", text: "alpha" }],
				isError: false,
				timestamp: 3,
			},
			{
				role: "toolResult",
				toolCallId: "call-2",
				toolName: "read",
				content: [{ type: "text", text: "beta" }],
				isError: false,
				timestamp: 4,
			},
		]),
	});

	assert.deepEqual(messages, [
		{ role: "system", content: "System" },
		{ role: "user", content: "Read two files" },
		{
			role: "assistant",
			content: "Reading both.",
			function_call: { name: "read", arguments: { path: "a.txt" } },
			functions_state_id: "6f0b1291-c7f3-43c6-bb2e-9f3efb2dc98e",
		},
		{ role: "function", content: JSON.stringify({ result: "alpha" }), name: "read" },
		{
			role: "assistant",
			content: "",
			function_call: { name: "read", arguments: { path: "b.txt" } },
			functions_state_id: "6f0b1291-c7f3-43c6-bb2e-9f3efb2dc98e",
		},
		{ role: "function", content: JSON.stringify({ result: "beta" }), name: "read" },
	]);
});

test("buildMessages adds a placeholder result when a tool result is missing", () => {
	const messages = buildMessages({
		systemPrompt: "",
		messages: asMessages([
			{
				role: "assistant",
				content: [{ type: "toolCall", id: "call-1", name: "read", arguments: {} }],
				api: "gigachat-chat",
				provider: "gigachat",
				model: "GigaChat-2-Max",
				usage: {
					input: 0,
					output: 0,
					cacheRead: 0,
					cacheWrite: 0,
					totalTokens: 0,
					cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
				},
				stopReason: "toolUse",
				timestamp: 1,
			},
		]),
	});

	assert.equal(messages.length, 2);
	assert.equal(messages[0]?.role, "assistant");
	assert.equal(messages[1]?.role, "function");
	assert.deepEqual(JSON.parse(messages[1]?.content ?? "{}"), { error: "Tool result is missing from the conversation." });
});

test("toFunctionContent passes JSON through, wraps text and errors", () => {
	assert.equal(toFunctionContent('{"temperature":27}'), '{"temperature":27}');
	assert.equal(toFunctionContent('[1,2,3]'), '[1,2,3]');
	assert.deepEqual(JSON.parse(toFunctionContent("plain output")), { result: "plain output" });
	assert.deepEqual(JSON.parse(toFunctionContent("boom", true)), { error: "boom" });
	assert.deepEqual(JSON.parse(toFunctionContent('{"code":7}', true)), { error: { code: 7 } });
	assert.equal(toFunctionContent("   "), "{}");
});

test("buildRequest declares functions and the automatic function-call mode", () => {
	const request = buildRequest({
		model: "GigaChat-2-Max",
		systemPrompt: "System",
		messages: [],
		tools: [TOOL],
		maxTokens: 512,
		temperature: 0.2,
		stream: true,
	});

	assert.equal(request.model, "GigaChat-2-Max");
	assert.equal(request.function_call, "auto");
	assert.equal(request.stream, true);
	assert.equal(request.max_tokens, 512);
	assert.equal(request.temperature, 0.2);
	assert.deepEqual(request.functions, [
		{ name: "read", description: "Read a file from disk", parameters: TOOL.parameters },
	]);
});

test("buildRequest omits functions without tools and honours an explicit tool choice", () => {
	const withoutTools = buildRequest({ model: "GigaChat", systemPrompt: "", messages: [], tools: [], stream: true });
	assert.equal(withoutTools.functions, undefined);
	assert.equal(withoutTools.function_call, undefined);
	assert.equal(withoutTools.max_tokens, undefined);

	const disabled = buildRequest({
		model: "GigaChat",
		systemPrompt: "",
		messages: [],
		tools: [TOOL],
		toolChoice: "none",
		stream: true,
	});
	assert.equal(disabled.function_call, "none");
});

test("buildRequest forwards a strict JSON schema response format unchanged", () => {
	const responseFormat = {
		type: "json_schema",
		json_schema: {
			name: "answer",
			strict: true,
			schema: {
				type: "object",
				properties: { answer: { type: "string" } },
				required: ["answer"],
				additionalProperties: false,
			},
		},
	};
	const original = structuredClone(responseFormat);
	const request = buildRequest({
		model: "GigaChat-2-Max",
		systemPrompt: "",
		messages: [],
		tools: [],
		stream: true,
		samplingParams: { response_format: responseFormat, repetition_penalty: 1.1 },
	});

	assert.deepEqual(request.response_format, original);
	assert.deepEqual(responseFormat, original);
	assert.equal(request.repetition_penalty, 1.1);
});

test("buildRequest forwards a plain text response format without schema fields", () => {
	const request = buildRequest({
		model: "GigaChat-2-Max",
		systemPrompt: "",
		messages: [],
		tools: [],
		stream: true,
		samplingParams: { response_format: { type: "text" } },
	});

	assert.deepEqual(request.response_format, { type: "text" });
});

test("buildRequest lets sampling parameters override named fields", () => {
	const request = buildRequest({
		model: "GigaChat",
		systemPrompt: "",
		messages: [],
		tools: [],
		stream: true,
		temperature: 0.5,
		samplingParams: { temperature: 0.9, repetition_penalty: 1.1 },
	});

	assert.equal(request.temperature, 0.9);
	assert.equal(request.repetition_penalty, 1.1);
});

function streamOf(chunks: string[]): ReadableStream<Uint8Array> {
	const encoder = new TextEncoder();
	return new ReadableStream<Uint8Array>({
		start(controller) {
			for (const chunk of chunks) controller.enqueue(encoder.encode(chunk));
			controller.close();
		},
	});
}

test("iterateSseData reassembles events split across chunks", async () => {
	const body = streamOf([
		'data: {"choices":[],',
		'\n\n',
		'data: {"choices":[]}\r\n\r\n',
		": comment line\n",
		"data: [DONE]\n\n",
	]);

	const events: string[] = [];
	for await (const data of iterateSseData(body)) events.push(data);

	assert.deepEqual(events, ['{"choices":[],', '{"choices":[]}', "[DONE]"]);
});

test("iterateSseData preserves UTF-8 characters split across byte chunks", async () => {
	const encoded = new TextEncoder().encode("data: \u041f\u0440\u0438\u0432\u0435\u0442\n\n");
	const splitAt = encoded.indexOf(0xd0) + 1;
	const body = new ReadableStream<Uint8Array>({
		start(controller) {
			controller.enqueue(encoded.slice(0, splitAt));
			controller.enqueue(encoded.slice(splitAt));
			controller.close();
		},
	});
	const events: string[] = [];
	for await (const data of iterateSseData(body)) events.push(data);
	assert.deepEqual(events, ["\u041f\u0440\u0438\u0432\u0435\u0442"]);
});

test("iterateSseData does not cancel the reader after normal EOF", async () => {
	let cancelled = false;
	const body = new ReadableStream<Uint8Array>({
		start(controller) {
			controller.enqueue(new TextEncoder().encode("data: complete\n\n"));
			controller.close();
		},
		cancel() {
			cancelled = true;
		},
	});
	for await (const _event of iterateSseData(body)) { /* consume */ }
	assert.equal(cancelled, false);
});

test("iterateSseData cancels the reader when iteration stops early", async () => {
	let cancelled = false;
	const body = new ReadableStream<Uint8Array>({
		start(controller) {
			controller.enqueue(new TextEncoder().encode("data: first\n\n"));
		},
		cancel() {
			cancelled = true;
		},
	});
	for await (const _event of iterateSseData(body)) break;
	assert.equal(cancelled, true);
});

test("iterateSseData yields a final data line without trimming payload spaces", async () => {
	const events: string[] = [];
	for await (const data of iterateSseData(streamOf(["data: final "]))) events.push(data);
	assert.deepEqual(events, ["final "]);
});

test("iterateSseData joins multiple data lines within one event", async () => {
	const body = streamOf(["data: first\ndata: second\n\n"]);
	const events: string[] = [];
	for await (const data of iterateSseData(body)) events.push(data);
	assert.deepEqual(events, ["first\nsecond"]);
});

test("mapFinishReason covers the documented finish reasons", () => {
	assert.equal(mapFinishReason("stop").stopReason, "stop");
	assert.equal(mapFinishReason("length").stopReason, "length");
	assert.equal(mapFinishReason("function_call").stopReason, "toolUse");
	assert.equal(mapFinishReason("function_call_error").stopReason, "error");
	assert.equal(mapFinishReason("blacklist").stopReason, "error");
});

test("normalizeOverflowMessage marks Russian overflow errors for pi", () => {
	assert.equal(
		normalizeOverflowMessage("\u041f\u0440\u0435\u0432\u044b\u0448\u0435\u043d \u0440\u0430\u0437\u043c\u0435\u0440 \u043a\u043e\u043d\u0442\u0435\u043a\u0441\u0442\u0430 \u043c\u043e\u0434\u0435\u043b\u0438"),
		"context_length_exceeded: \u041f\u0440\u0435\u0432\u044b\u0448\u0435\u043d \u0440\u0430\u0437\u043c\u0435\u0440 \u043a\u043e\u043d\u0442\u0435\u043a\u0441\u0442\u0430 \u043c\u043e\u0434\u0435\u043b\u0438",
	);
	assert.equal(normalizeOverflowMessage("The context is too large"), "context_length_exceeded: The context is too large");
	assert.equal(normalizeOverflowMessage("GigaChat request failed (404)"), "GigaChat request failed (404)");
});

test("tool signatures round-trip and ignore foreign payloads", () => {
	const signature = encodeToolSignature("77d3fb14-457a-46ba-937e-8d856156d003");
	assert.equal(decodeFunctionsStateId(signature), "77d3fb14-457a-46ba-937e-8d856156d003");
	assert.equal(decodeFunctionsStateId('{"openai":{"encrypted":"x"}}'), undefined);
	assert.equal(decodeFunctionsStateId('{"gigachat":{"functionsStateId":42}}'), undefined);
	assert.equal(decodeFunctionsStateId("not json"), undefined);
	assert.equal(decodeFunctionsStateId(undefined), undefined);
});
test("extractImages reads base64 image blocks", () => {
	const content = [
		{ type: "text", text: "What is this?" },
		{ type: "image", data: "AAAA", mimeType: "image/png" },
		{ type: "thinking", thinking: "ignored" },
		{ type: "image", data: "BBBB" },
	];
	assert.deepEqual(extractImages(content), [
		{ data: "AAAA", mimeType: "image/png" },
		{ data: "BBBB", mimeType: "image/jpeg" },
	]);
	assert.deepEqual(extractImages("plain text"), []);
	assert.deepEqual(extractImages(undefined), []);
});

test("buildRequest keeps each picture with its own message", () => {
	const request = buildRequest({
		model: "GigaChat-2-Max",
		systemPrompt: "",
		messages: asMessages([
			{
				role: "user",
				content: [
					{ type: "text", text: "Old picture" },
					{ type: "image", data: "OLD", mimeType: "image/png" },
				],
				timestamp: Date.now(),
			},
			{ role: "assistant", content: [{ type: "text", text: "A cat." }], timestamp: Date.now() },
			{
				role: "user",
				content: [
					{ type: "text", text: "And this one?" },
					{ type: "image", data: "NEW", mimeType: "image/png" },
				],
				timestamp: Date.now(),
			},
		]),
		tools: [],
		stream: true,
		imageAttachments: new Map([[2, ["file-2"]]]),
	});

	// Attachments travel on the message itself: a request-level array is ignored
	// by GigaChat without an error, which silently hides the picture.
	assert.equal("attachments" in request, false);
	assert.deepEqual(request.messages, [
		{ role: "user", content: "Old picture\n[image omitted]" },
		{ role: "assistant", content: "A cat." },
		{ role: "user", content: "And this one?\n[image attached]", attachments: ["file-2"] },
	]);
});

test("buildRequest attaches every uploaded picture to its own message", () => {
	const request = buildRequest({
		model: "GigaChat-2-Max",
		systemPrompt: "",
		messages: asMessages([
			{
				role: "user",
				content: [
					{ type: "text", text: "Look at this table" },
					{ type: "image", data: "IMG", mimeType: "image/png" },
				],
				timestamp: 1,
			},
			{ role: "assistant", content: [{ type: "text", text: "Three columns." }], timestamp: 2 },
			{ role: "user", content: [{ type: "text", text: "What is in the third one?" }], timestamp: 3 },
		]),
		tools: [],
		stream: true,
		imageAttachments: new Map([[0, ["file-1"]]]),
	});

	// The older user message keeps its picture, so a follow-up still reaches the
	// model with the image without re-sending it as a request-level attachment.
	assert.deepEqual(request.messages, [
		{ role: "user", content: "Look at this table\n[image attached]", attachments: ["file-1"] },
		{ role: "assistant", content: "Three columns." },
		{ role: "user", content: "What is in the third one?" },
	]);
});

test("buildRequest sends a single picture per message", () => {
	const request = buildRequest({
		model: "GigaChat-2-Max",
		systemPrompt: "",
		messages: asMessages([
			{
				role: "user",
				content: [
					{ type: "text", text: "both screenshots" },
					{ type: "image", data: "ONE", mimeType: "image/png" },
					{ type: "image", data: "TWO", mimeType: "image/png" },
				],
				timestamp: 1,
			},
		]),
		tools: [],
		stream: true,
		imageAttachments: new Map([[0, ["file-1", "file-2"]]]),
	});

	// A message holds one picture in GigaChat: the second id would be dropped
	// silently, so it follows in a user message of its own.
	assert.deepEqual(request.messages, [
		{ role: "user", content: "both screenshots\n[image attached]\n[image attached]", attachments: ["file-1"] },
		{ role: "user", content: "[image attached]", attachments: ["file-2"] },
	]);
});

test("buildRequest queues extra pictures of a tool result after the function message", () => {
	const request = buildRequest({
		model: "GigaChat-2-Max",
		systemPrompt: "",
		messages: asMessages([
			{ role: "user", content: "compare both screenshots", timestamp: 1 },
			{
				role: "assistant",
				content: [{ type: "toolCall", id: "call-1", name: "read", arguments: { path: "shots" } }],
				timestamp: 2,
			},
			{
				role: "toolResult",
				toolCallId: "call-1",
				toolName: "read",
				content: [
					{ type: "image", data: "ONE", mimeType: "image/png" },
					{ type: "image", data: "TWO", mimeType: "image/png" },
				],
				isError: false,
				timestamp: 3,
			},
		]),
		tools: [],
		stream: true,
		imageAttachments: new Map([[2, ["file-a", "file-b"]]]),
	});

	assert.deepEqual(request.messages, [
		{ role: "user", content: "compare both screenshots" },
		{ role: "assistant", content: "", function_call: { name: "read", arguments: { path: "shots" } } },
		{
			role: "function",
			content: JSON.stringify({ result: "[image attached]\n[image attached]" }),
			name: "read",
			attachments: ["file-a"],
		},
		{ role: "user", content: "[image attached]", attachments: ["file-b"] },
	]);
});

test("findAttachmentImageIndices ignores transcripts without images", () => {
	assert.deepEqual(findAttachmentImageIndices(asMessages([{ role: "user", content: "hi", timestamp: 1 }])), []);
	assert.deepEqual(findAttachmentImageIndices([]), []);
});

test("findAttachmentImageIndices collects every message that carries a picture", () => {
	const messages = asMessages([
		{
			role: "user",
			content: [{ type: "image", data: "A", mimeType: "image/png" }],
			timestamp: 1,
		},
		{ role: "assistant", content: [{ type: "text", text: "ok" }], timestamp: 2 },
		{
			role: "user",
			content: [
				{ type: "text", text: "and these two?" },
				{ type: "image", data: "B", mimeType: "image/png" },
				{ type: "image", data: "C", mimeType: "image/png" },
			],
			timestamp: 3,
		},
	]);

	assert.deepEqual(findAttachmentImageIndices(messages), [0, 2]);
});

test("findAttachmentImageIndices keeps at most ten pictures", () => {
	const messages = asMessages(
		Array.from({ length: 12 }, (_, index) => ({
			role: "user",
			content: [{ type: "image", data: `IMG-${index}`, mimeType: "image/png" }],
			timestamp: index,
		})),
	);

	// GigaChat accepts ten images per request; the newest ones win.
	assert.deepEqual(findAttachmentImageIndices(messages), [2, 3, 4, 5, 6, 7, 8, 9, 10, 11]);
});

test("findAttachmentImageIndices picks up a screenshot returned by the read tool", () => {
	const messages = asMessages([
		{ role: "user", content: "look at the screenshot", timestamp: 1 },
		{
			role: "assistant",
			content: [{ type: "toolCall", id: "call-1", name: "read", arguments: { path: "shot.png" } }],
			timestamp: 2,
		},
		{
			role: "toolResult",
			toolCallId: "call-1",
			toolName: "read",
			content: [{ type: "image", data: "SHOT", mimeType: "image/png" }],
			isError: false,
			timestamp: 3,
		},
	]);

	assert.deepEqual(findAttachmentImageIndices(messages), [2]);

	const request = buildRequest({
		model: "GigaChat-2-Max",
		systemPrompt: "",
		messages,
		tools: [],
		stream: true,
		imageAttachments: new Map([[2, ["file-shot"]]]),
	});

	assert.deepEqual(request.messages, [
		{ role: "user", content: "look at the screenshot" },
		{
			role: "assistant",
			content: "",
			function_call: { name: "read", arguments: { path: "shot.png" } },
		},
		// GigaChat function content is a JSON string, so the picture is announced
		// there while the file id travels in the message's own `attachments`.
		{
			role: "function",
			content: JSON.stringify({ result: "[image attached]" }),
			name: "read",
			attachments: ["file-shot"],
		},
	]);
});

test("buildRequest keeps the placeholder when nothing was uploaded", () => {
	const request = buildRequest({
		model: "GigaChat-2-Max",
		systemPrompt: "",
		messages: asMessages([
			{
				role: "user",
				content: [{ type: "image", data: "NEW", mimeType: "image/png" }],
				timestamp: Date.now(),
			},
		]),
		tools: [],
		stream: true,
	});

	assert.equal("attachments" in request, false);
	assert.equal(request.messages.length, 1);
	assert.match(String(request.messages[0]?.content), /image omitted/);
});
