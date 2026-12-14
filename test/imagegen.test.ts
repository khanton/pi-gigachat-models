/**
 * Tests for GigaChat image generation.
 */

import assert from "node:assert/strict";
import test from "node:test";

import type { ImagesContext } from "@earendil-works/pi-ai";

import { clearFileCache } from "../src/files.ts";
import { generateImages, gigachatImageModel } from "../src/imagegen.ts";

const BASE_URL = "https://api.example/v1";
const MODEL = gigachatImageModel(BASE_URL);

const PNG_BYTES = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const PNG_BASE64 = Buffer.from(PNG_BYTES).toString("base64");

interface Captured {
	url: string;
	init: RequestInit;
}

interface Route {
	/** Substring the URL must contain. */
	match: string;
	respond: (init: RequestInit) => Response;
}

function routedFetch(routes: Route[]): { fetchImpl: typeof globalThis.fetch; requests: Captured[] } {
	const requests: Captured[] = [];
	const fetchImpl = (async (url: string | URL | Request, init?: RequestInit) => {
		const target = String(url);
		requests.push({ url: target, init: init ?? {} });
		const route = routes.find((candidate) => target.includes(candidate.match));
		if (!route) throw new Error(`unexpected request to ${target}`);
		return route.respond(init ?? {});
	}) as unknown as typeof globalThis.fetch;
	return { fetchImpl, requests };
}

function jsonResponse(body: unknown, status = 200): Response {
	return new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
}

function generationResponse(body: unknown): Response {
	return jsonResponse(body);
}

/**
 * Response of a real v2 generation turn: images in `messages[].content[].files[]`
 * with a top-level `finish_reason` and `input_tokens`/`output_tokens` usage.
 */
function v2Response(options: {
	files?: { id: string; mime?: string }[];
	text?: string;
	finishReason?: string;
} = {}): Response {
	const files = options.files ?? [];
	const content: Record<string, unknown>[] = [];
	if (files.length > 0) {
		content.push({ files: files.map((file) => ({ ...file, target: "image" })) });
	}
	if (options.text !== undefined) content.push({ text: options.text });
	return jsonResponse({
		model: "GigaChat-2-Max:2.0.30.01",
		created_at: 1_797_259_950,
		messages: [{ role: "assistant", content }],
		finish_reason: options.finishReason ?? "stop",
		usage: {
			input_tokens: 12,
			input_tokens_details: { prompt_tokens: 12, cached_tokens: 4 },
			output_tokens: 34,
			total_tokens: 46,
		},
	});
}

function imageContentResponse(): Response {
	return new Response(new Blob([new Uint8Array(PNG_BYTES)]), {
		status: 200,
		headers: { "Content-Type": "application/octet-stream", "Content-Disposition": 'attachment; filename="image.png"' },
	});
}

function prompt(text: string, images: ImagesContext["input"] = []): ImagesContext {
	return { input: [{ type: "text", text }, ...images] };
}

test("generateImages sends the image_generate tool and a text content block", async () => {
	clearFileCache();
	const { fetchImpl, requests } = routedFetch([
		{ match: "/chat/completions", respond: () => v2Response({ files: [{ id: "image-1", mime: "image/jpeg" }] }) },
		{ match: "/content", respond: () => imageContentResponse() },
	]);

	const result = await generateImages(MODEL, prompt("нарисуй кота"), { apiKey: "token", fetch: fetchImpl });

	assert.equal(result.stopReason, "stop");
	assert.equal(result.output.length, 1);
	assert.equal(result.output[0]?.type === "image" ? result.output[0].mimeType : undefined, "image/jpeg");
	const chat = requests.find((request) => request.url.includes("/chat/completions"));
	assert.ok(chat);
	assert.equal(chat.url, "https://api.example/v2/chat/completions");
	const body = JSON.parse(String(chat.init.body)) as Record<string, unknown>;
	// GigaChat has no `GigaChat-Image` model: the tool runs inside a chat model.
	assert.equal(body.model, "GigaChat-2-Max");
	assert.deepEqual(body.tools, [{ image_generate: {} }]);
	assert.deepEqual(body.tool_config, { mode: "auto" });
	assert.equal(body.stream, false);
	const messages = body.messages as { role: string; content: { type: string; text?: string }[] }[];
	assert.equal(messages[0]?.role, "user");
	assert.deepEqual(messages[0]?.content, [{ type: "text", text: "нарисуй кота" }]);
});

test("generateImages lets GIGACHAT_IMAGE_MODEL pick the model that runs the tool", async () => {
	clearFileCache();
	const previous = process.env.GIGACHAT_IMAGE_MODEL;
	process.env.GIGACHAT_IMAGE_MODEL = "GigaChat-3-Pro";
	try {
		const { fetchImpl, requests } = routedFetch([
			{ match: "/chat/completions", respond: () => v2Response({ text: "рисую" }) },
		]);

		const result = await generateImages(MODEL, prompt("нарисуй кота"), { apiKey: "token", fetch: fetchImpl });

		assert.equal(result.stopReason, "error");
		const body = JSON.parse(String(requests[0]?.init.body)) as Record<string, unknown>;
		assert.equal(body.model, "GigaChat-3-Pro");
	} finally {
		if (previous === undefined) delete process.env.GIGACHAT_IMAGE_MODEL;
		else process.env.GIGACHAT_IMAGE_MODEL = previous;
	}
});

test("generateImages explains a model id the service does not know", async () => {
	clearFileCache();
	const { fetchImpl } = routedFetch([
		{ match: "/chat/completions", respond: () => jsonResponse({ status: 404, message: "No such model" }, 404) },
	]);

	const result = await generateImages(MODEL, prompt("нарисуй кота"), { apiKey: "token", fetch: fetchImpl });

	assert.equal(result.stopReason, "error");
	assert.match(result.errorMessage ?? "", /GigaChat-2-Max/);
	assert.match(result.errorMessage ?? "", /GIGACHAT_IMAGE_MODEL/);
});

test("generateImages uploads reference images before asking for a generation", async () => {
	clearFileCache();
	const { fetchImpl, requests } = routedFetch([
		{ match: "/files", respond: () => jsonResponse({ id: "uploaded-1" }) },
		{ match: "/chat/completions", respond: () => v2Response({ files: [{ id: "image-1" }] }) },
		{ match: "/content", respond: () => imageContentResponse() },
	]);

	const result = await generateImages(MODEL, prompt("сделай похожее", [{ type: "image", data: PNG_BASE64, mimeType: "image/png" }]), {
		apiKey: "token",
		fetch: fetchImpl,
	});

	assert.equal(result.stopReason, "stop");
	const uploadIndex = requests.findIndex((request) => request.init.method === "POST" && request.url.endsWith("/files"));
	const chatIndex = requests.findIndex((request) => request.url.includes("/chat/completions"));
	assert.ok(uploadIndex >= 0 && chatIndex >= 0);
	assert.ok(uploadIndex < chatIndex, "the upload happens before the chat call");
	const body = JSON.parse(String(requests[chatIndex]?.init.body)) as { messages: { content: Record<string, unknown>[] }[] };
	assert.deepEqual(body.messages[0]?.content, [
		{ type: "text", text: "сделай похожее" },
		{ type: "files", files: [{ id: "uploaded-1" }] },
	]);
});

test("generateImages downloads every returned image and reports usage", async () => {
	clearFileCache();
	const { fetchImpl, requests } = routedFetch([
		{ match: "/chat/completions", respond: () => v2Response({ files: [{ id: "image-1" }, { id: "image-2" }] }) },
		{ match: "/content", respond: () => imageContentResponse() },
	]);

	const result = await generateImages(MODEL, prompt("две картинки"), { apiKey: "token", fetch: fetchImpl });

	assert.equal(result.stopReason, "stop");
	assert.equal(result.output.length, 2);
	for (const block of result.output) {
		assert.equal(block.type, "image");
		if (block.type !== "image") continue;
		assert.equal(block.data, PNG_BASE64);
		assert.equal(block.mimeType, "image/png");
	}
	assert.equal(result.usage?.input, 16, "v2 uncached input plus cache reads");
	assert.equal(result.usage?.output, 34);
	assert.equal(result.usage?.cacheRead, 4);
	assert.equal(result.usage?.totalTokens, 50);
	assert.deepEqual(
		requests.filter((request) => request.url.includes("/content")).map((request) => request.url),
		[`${BASE_URL}/files/image-1/content`, `${BASE_URL}/files/image-2/content`],
	);
});

test("generateImages reports a missing tariff instead of throwing", async () => {
	clearFileCache();
	const { fetchImpl } = routedFetch([
		{ match: "/chat/completions", respond: () => jsonResponse({ message: "forbidden" }, 403) },
	]);

	const result = await generateImages(MODEL, prompt("нарисуй кота"), { apiKey: "token", fetch: fetchImpl });

	assert.equal(result.stopReason, "error");
	assert.match(result.errorMessage ?? "", /image_generate/);
	assert.match(result.errorMessage ?? "", /tariff/);
});

test("generateImages accepts the v1-shaped choices response", async () => {
	clearFileCache();
	const { fetchImpl } = routedFetch([
		{ match: "/chat/completions", respond: () => generationResponse({
			id: "response-1",
			choices: [{
				message: { content: [{ type: "files", files: [{ id: "image-1", target: "image" }] }] },
				finish_reason: "stop",
			}],
			usage: { prompt_tokens: 12, completion_tokens: 34, total_tokens: 46 },
		}) },
		{ match: "/content", respond: () => imageContentResponse() },
	]);

	const result = await generateImages(MODEL, prompt("нарисуй кота"), { apiKey: "token", fetch: fetchImpl });

	assert.equal(result.stopReason, "stop");
	assert.equal(result.responseId, "response-1");
	assert.equal(result.output.length, 1);
	assert.equal(result.usage?.input, 12);
	assert.equal(result.usage?.totalTokens, 46);
});

test("generateImages reports a content-filter refusal", async () => {
	clearFileCache();
	const { fetchImpl } = routedFetch([
		{ match: "/chat/completions", respond: () => v2Response({ finishReason: "blacklist" }) },
	]);

	const result = await generateImages(MODEL, prompt("недопустимый запрос"), { apiKey: "token", fetch: fetchImpl });

	assert.equal(result.stopReason, "error");
	assert.match(result.errorMessage ?? "", /blacklist/);
});

test("generateImages reports an empty generation", async () => {
	clearFileCache();
	const { fetchImpl } = routedFetch([
		{ match: "/chat/completions", respond: () => v2Response({ text: "не могу" }) },
	]);

	const result = await generateImages(MODEL, prompt("нарисуй кота"), { apiKey: "token", fetch: fetchImpl });

	assert.equal(result.stopReason, "error");
	assert.match(result.errorMessage ?? "", /without returning any images/);
});

test("generateImages sends the configured client id to generation and downloads", async () => {
	clearFileCache();
	const previous = process.env.GIGACHAT_CLIENT_ID;
	process.env.GIGACHAT_CLIENT_ID = "client-1";
	try {
		const { fetchImpl, requests } = routedFetch([
			{ match: "/chat/completions", respond: () => v2Response({ files: [{ id: "image-1" }] }) },
			{ match: "/content", respond: () => imageContentResponse() },
		]);

		await generateImages(MODEL, prompt("нарисуй кота"), { apiKey: "token", fetch: fetchImpl });

		const chat = requests.find((request) => request.url.includes("/chat/completions"));
		const download = requests.find((request) => request.url.includes("/content"));
		assert.ok(chat && download);
		assert.equal(new Headers(chat.init.headers).get("x-client-id"), "client-1");
		assert.equal(new Headers(download.init.headers).get("x-client-id"), "client-1");
	} finally {
		if (previous === undefined) delete process.env.GIGACHAT_CLIENT_ID;
		else process.env.GIGACHAT_CLIENT_ID = previous;
	}
});