/**
 * Tests for the GigaChat image upload helper.
 */

import assert from "node:assert/strict";
import test from "node:test";

import { clearFileCache, downloadFile, uploadImage, uploadImages } from "../src/files.ts";
import { gigaChatDispatcher } from "../src/tls.ts";

const BASE_URL = "https://api.example/v1";
const PNG_BASE64 = "iVBORw0KGgoAAAANSUhEUg==";

interface Captured {
	url: string;
	init: RequestInit;
}

function stubFetch(handler: (url: string, init: RequestInit) => Response): {
	fetchImpl: typeof globalThis.fetch;
	requests: Captured[];
} {
	const requests: Captured[] = [];
	const fetchImpl = (async (url: string | URL | Request, init?: RequestInit) => {
		const target = String(url);
		requests.push({ url: target, init: init ?? {} });
		return handler(target, init ?? {});
	}) as unknown as typeof globalThis.fetch;
	return { fetchImpl, requests };
}

function jsonResponse(body: unknown, status = 200): Response {
	return new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
}

test("uploadImage posts multipart data and returns the file id", async () => {
	clearFileCache();
	const { fetchImpl, requests } = stubFetch(() => jsonResponse({ id: "file-1" }));

	const id = await uploadImage({
		baseUrl: `${BASE_URL}/`,
		apiKey: "token",
		data: PNG_BASE64,
		mimeType: "image/png",
		fetchImpl,
	});

	assert.equal(id, "file-1");
	assert.equal(requests.length, 1);
	assert.equal(requests[0]?.url, `${BASE_URL}/files`);
	const headers = new Headers(requests[0]?.init.headers);
	assert.equal(headers.get("authorization"), "Bearer token");
	assert.equal(headers.get("content-type"), null); // FormData supplies its own boundary.
	assert.match(String(headers.get("x-request-id")), /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i);
	assert.equal(headers.get("x-session-id"), null);
	assert.equal(headers.get("x-client-id"), null);
	const body = requests[0]?.init.body;
	assert.ok(body instanceof FormData);
	assert.equal(body.get("purpose"), "general");
	const file = body.get("file");
	assert.ok(file instanceof Blob);
	assert.equal(file.type, "image/png");
	assert.equal(file.size, Buffer.from(PNG_BASE64, "base64").length);
});

test("uploadImage caches ids per image content", async () => {
	clearFileCache();
	const { fetchImpl, requests } = stubFetch(() => jsonResponse({ id: "file-1" }));

	const first = await uploadImage({ baseUrl: BASE_URL, apiKey: "token", data: PNG_BASE64, mimeType: "image/png", fetchImpl });
	const second = await uploadImage({ baseUrl: BASE_URL, apiKey: "token", data: PNG_BASE64, mimeType: "image/png", fetchImpl });
	const other = await uploadImage({
		baseUrl: BASE_URL,
		apiKey: "token",
		data: Buffer.from("second image").toString("base64"),
		mimeType: "image/png",
		fetchImpl,
	});

	assert.equal(first, "file-1");
	assert.equal(second, "file-1");
	assert.equal(other, "file-1");
	assert.equal(requests.length, 2, "the identical image is uploaded once");
});

test("uploadImage reports rejected uploads", async () => {
	clearFileCache();
	const { fetchImpl } = stubFetch(() => jsonResponse({ message: "bad image" }, 400));

	await assert.rejects(
		() => uploadImage({ baseUrl: BASE_URL, apiKey: "token", data: PNG_BASE64, mimeType: "image/png", fetchImpl }),
		/GigaChat rejected the image upload \(400/,
	);
});

test("uploadImage rejects responses without an id", async () => {
	clearFileCache();
	const { fetchImpl } = stubFetch(() => jsonResponse({ ok: true }));

	await assert.rejects(
		() => uploadImage({ baseUrl: BASE_URL, apiKey: "token", data: PNG_BASE64, mimeType: "image/png", fetchImpl }),
		/without a file id/,
	);
});

test("uploadImages keeps the input order", async () => {
	clearFileCache();
	let call = 0;
	const { fetchImpl } = stubFetch(() => {
		call += 1;
		return jsonResponse({ id: `file-${call}` });
	});

	const ids = await uploadImages(
		[
			{ data: Buffer.from("a").toString("base64"), mimeType: "image/jpeg" },
			{ data: Buffer.from("b").toString("base64"), mimeType: "image/jpeg" },
		],
		{ baseUrl: BASE_URL, apiKey: "token", fetchImpl },
	);

	assert.deepEqual(ids, ["file-1", "file-2"]);
});

test("extensionFor falls back to jpg for unknown types", async () => {
	clearFileCache();
	const { fetchImpl, requests } = stubFetch(() => jsonResponse({ id: "file-1" }));
	await uploadImage({ baseUrl: BASE_URL, apiKey: "token", data: PNG_BASE64, mimeType: "image/svg+xml", fetchImpl });

	const body = requests[0]?.init.body as FormData;
	const file = body.get("file") as File;
	assert.equal(file.name, "image.jpg");
});
test("uploadImage forwards the session and client identifiers", async () => {
	clearFileCache();
	const { fetchImpl, requests } = stubFetch(() => jsonResponse({ id: "file-1" }));

	await uploadImage({
		baseUrl: BASE_URL,
		apiKey: "token",
		data: PNG_BASE64,
		mimeType: "image/png",
		sessionId: "session-7",
		clientId: "client-7",
		fetchImpl,
	});

	const headers = new Headers(requests[0]?.init.headers);
	assert.equal(headers.get("x-session-id"), "session-7");
	assert.equal(headers.get("x-client-id"), "client-7");
});

test("uploadImage keeps caller header overrides", async () => {
	clearFileCache();
	const { fetchImpl, requests } = stubFetch(() => jsonResponse({ id: "file-1" }));

	await uploadImage({
		baseUrl: BASE_URL,
		apiKey: "token",
		data: Buffer.from("override").toString("base64"),
		mimeType: "image/png",
		headers: { "X-Client-ID": "from-chat", Accept: "application/vnd.gigachat+json" },
		fetchImpl,
	});

	const headers = new Headers(requests[0]?.init.headers);
	assert.equal(headers.get("x-client-id"), "from-chat");
	assert.equal(headers.get("accept"), "application/vnd.gigachat+json");
});

test("uploadImage sends the request through the GigaChat TLS dispatcher", async () => {
	clearFileCache();
	const { fetchImpl, requests } = stubFetch(() => jsonResponse({ id: "file-1" }));

	await uploadImage({ baseUrl: BASE_URL, apiKey: "token", data: PNG_BASE64, mimeType: "image/png", fetchImpl });

	// Without the dispatcher the upload dies in the TLS handshake: api.giga.chat
	// is signed by the Russian Trusted CA, which Node does not ship.
	const init = requests[0]?.init as RequestInit & { dispatcher?: unknown };
	assert.equal(init.dispatcher, gigaChatDispatcher());
});

test("uploadImage explains TLS handshake failures", async () => {
	clearFileCache();
	const fetchImpl = (async () => {
		throw new TypeError("fetch failed", {
			cause: new Error("self-signed certificate in certificate chain"),
		});
	}) as unknown as typeof globalThis.fetch;

	await assert.rejects(
		() => uploadImage({ baseUrl: BASE_URL, apiKey: "token", data: PNG_BASE64, mimeType: "image/png", fetchImpl }),
		/TLS handshake/,
	);
});

test("uploadImage rethrows unrelated transport failures", async () => {
	clearFileCache();
	const fetchImpl = (async () => {
		throw new TypeError("fetch failed", { cause: new Error("getaddrinfo ENOTFOUND api.example") });
	}) as unknown as typeof globalThis.fetch;

	await assert.rejects(
		() => uploadImage({ baseUrl: BASE_URL, apiKey: "token", data: PNG_BASE64, mimeType: "image/png", fetchImpl }),
		/^TypeError: fetch failed$/,
	);
});

function contentResponse(bytes: Uint8Array, headers: Record<string, string>): Response {
	return new Response(new Blob([new Uint8Array(bytes)]), { status: 200, headers });
}

test("downloadFile returns base64 bytes and recovers the MIME type from the filename", async () => {
	const bytes = new Uint8Array([0x89, 0x50, 0x4e, 0x47]);
	const { fetchImpl, requests } = stubFetch(() =>
		contentResponse(bytes, {
			"Content-Type": "application/octet-stream",
			"Content-Disposition": 'attachment; filename="generated.png"',
		}),
	);

	const file = await downloadFile({ baseUrl: `${BASE_URL}/`, apiKey: "token", fileId: "file 1", fetchImpl });

	assert.equal(requests[0]?.url, `${BASE_URL}/files/file%201/content`);
	assert.equal(requests[0]?.init.method, "GET");
	assert.equal(new Headers(requests[0]?.init.headers).get("authorization"), "Bearer token");
	assert.equal(file.mimeType, "image/png");
	assert.equal(file.data, Buffer.from(bytes).toString("base64"));
});

test("downloadFile falls back to the service Content-Type", async () => {
	const bytes = new Uint8Array([1, 2, 3]);
	const { fetchImpl } = stubFetch(() =>
		contentResponse(bytes, {
			"Content-Type": "image/webp",
			"Content-Disposition": "attachment; filename=generated.bin",
		}),
	);

	const file = await downloadFile({ baseUrl: BASE_URL, apiKey: "token", fileId: "file-1", fetchImpl });

	assert.equal(file.mimeType, "image/webp");
});

test("downloadFile rejects files above the byte ceiling", async () => {
	const bytes = new Uint8Array(16 * 1024 * 1024);
	const { fetchImpl } = stubFetch(() => contentResponse(bytes, { "Content-Type": "image/png" }));

	await assert.rejects(
		() => downloadFile({ baseUrl: BASE_URL, apiKey: "token", fileId: "file-1", fetchImpl }),
		/15 MB ceiling/,
	);
});

test("downloadFile sends the configured client id", async () => {
	const { fetchImpl, requests } = stubFetch(() => contentResponse(new Uint8Array([1]), { "Content-Type": "image/png" }));

	await downloadFile({ baseUrl: BASE_URL, apiKey: "token", fileId: "file-1", fetchImpl, clientId: "client-1" });

	assert.equal(new Headers(requests[0]?.init.headers).get("x-client-id"), "client-1");
});
