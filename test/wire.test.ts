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
	findAttachmentImageIndex,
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
	const encoded = new TextEncoder().encode("data: Привет\n\n");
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
	assert.deepEqual(events, ["Привет"]);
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
		normalizeOverflowMessage("Превышен размер контекста модели"),
		"context_length_exceeded: Превышен размер контекста модели",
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

test("buildRequest drops the images of the message whose files were uploaded", () => {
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
		attachments: [{ file_id: "file-1" }],
		attachmentsMessageIndex: 2,
	});

	assert.deepEqual(request.attachments, [{ file_id: "file-1" }]);
	assert.deepEqual(request.messages, [
		{ role: "user", content: "Old picture\n[image omitted]" },
		{ role: "assistant", content: "A cat." },
		{ role: "user", content: "And this one?\n[image attached]" },
	]);
});

test("findAttachmentImageIndex keeps an older picture attached to a follow-up", () => {
	const messages = asMessages([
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
	]);

	// GigaChat reads request-level attachments only, so the picture has to be
	// re-sent even though the newest user message carries no image.
	assert.equal(findAttachmentImageIndex(messages), 0);

	const request = buildRequest({
		model: "GigaChat-2-Max",
		systemPrompt: "",
		messages,
		tools: [],
		stream: true,
		attachments: [{ file_id: "file-1" }],
		attachmentsMessageIndex: 0,
	});

	assert.deepEqual(request.attachments, [{ file_id: "file-1" }]);
	assert.deepEqual(request.messages, [
		{ role: "user", content: "Look at this table\n[image attached]" },
		{ role: "assistant", content: "Three columns." },
		{ role: "user", content: "What is in the third one?" },
	]);
});

test("findAttachmentImageIndex ignores transcripts without images", () => {
	assert.equal(findAttachmentImageIndex(asMessages([{ role: "user", content: "hi", timestamp: 1 }])), -1);
	assert.equal(findAttachmentImageIndex([]), -1);
});

test("findAttachmentImageIndex picks up a screenshot returned by the read tool", () => {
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

	assert.equal(findAttachmentImageIndex(messages), 2);

	const request = buildRequest({
		model: "GigaChat-2-Max",
		systemPrompt: "",
		messages,
		tools: [],
		stream: true,
		attachments: [{ file_id: "file-shot" }],
		attachmentsMessageIndex: 2,
	});

	assert.deepEqual(request.attachments, [{ file_id: "file-shot" }]);
	assert.deepEqual(request.messages, [
		{ role: "user", content: "look at the screenshot" },
		{
			role: "assistant",
			content: "",
			function_call: { name: "read", arguments: { path: "shot.png" } },
		},
		// GigaChat function content is a JSON string, so the picture is announced
		// there while the file id travels in `attachments`.
		{ role: "function", content: JSON.stringify({ result: "[image attached]" }), name: "read" },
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

	assert.equal(request.attachments, undefined);
	assert.equal(request.messages.length, 1);
	assert.match(String(request.messages[0]?.content), /image omitted/);
});
