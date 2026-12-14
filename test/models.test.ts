/**
 * Tests for model discovery and provider assembly.
 */

import assert from "node:assert/strict";
import test from "node:test";

import { createGigaChatProvider, default as gigachat } from "../src/index.ts";
import { clearTokenCache, createGigaChatAuth } from "../src/auth.ts";
import { USER_AGENT } from "../src/constants.ts";
import { KNOWN_MODELS, discoverModels, staticModels } from "../src/models.ts";

const BASE_URL = "https://api.example/v1";
const AUTH_URL = "https://auth.example/api/v2/oauth";

function jsonResponse(body: unknown, status = 200): Response {
	return new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
}

function stubFetch(handler: (url: string) => Response) {
	const urls: string[] = [];
	const fetchImpl = (async (url: string | URL | Request) => {
		const value = String(url);
		urls.push(value);
		return handler(value);
	}) as unknown as typeof globalThis.fetch;
	return { fetchImpl, urls };
}

function catalogFetch(models: unknown[]) {
	return stubFetch((url) => {
		if (url.includes("/oauth")) {
			return jsonResponse({ access_token: "token", expires_at: Math.floor(Date.now() / 1000) + 1800 });
		}
		return jsonResponse({ object: "list", data: models });
	});
}

/** Fetch stub that records the URL and headers of every request. */
function recordingFetch(handler: (url: string) => Response) {
	const requests: { url: string; headers: Headers }[] = [];
	const fetchImpl = (async (url: string | URL | Request, init?: RequestInit) => {
		const value = String(url);
		requests.push({ url: value, headers: new Headers(init?.headers) });
		return handler(value);
	}) as unknown as typeof globalThis.fetch;
	return { fetchImpl, requests };
}

test("staticModels exposes the documented catalog", () => {
	const models = staticModels(BASE_URL);
	assert.deepEqual(
		models.map((model) => model.id),
		[
			"GigaChat-3-Ultra",
			"GigaChat-2-Max",
			"GigaChat-2-Pro",
			"GigaChat-2-Lite",
			"GigaChat-2",
			"GigaChat-3-Pro",
			"GigaChat-3-Lightning",
		],
	);
	assert.deepEqual(
		models.map((model) => model.id),
		KNOWN_MODELS.map((spec) => spec.id),
	);
	for (const [index, model] of models.entries()) {
		assert.equal(model.contextWindow, 128_000);
		assert.equal(model.maxTokens, 8_192);
		assert.equal(model.contextWindow, KNOWN_MODELS[index]?.contextWindow);
		assert.equal(model.maxTokens, KNOWN_MODELS[index]?.maxTokens);
		assert.equal(model.provider, "gigachat");
		assert.equal(model.api, "gigachat-chat");
		assert.equal(model.baseUrl, BASE_URL);
		assert.deepEqual(model.input, ["text", "image"]);
		assert.deepEqual(model.cost, { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 });
		assert.deepEqual(model.inputLimits, {
			images: { maxPerMessage: 1, maxPerRequest: 10, resize: { maxBytes: 15 * 1024 * 1024 } },
		});
	}
});

test("discoverModels keeps documented order and appends new chat models", async () => {
	const { fetchImpl, urls } = catalogFetch([
		{ id: "GigaChat-2-Max", type: "chat" },
		{ id: "GigaChat:2.0.28.2", type: "chat" },
		{ id: "Embeddings", type: "embedder" },
		{ id: "GigaChat-3-Ultra", type: "chat" },
		{ id: "GigaChat-2-Max", type: "chat" },
		{ id: "GigaChat-2-Max:2.0.28.2", type: "chat" },
	]);

	const models = await discoverModels({
		credential: { type: "api_key", key: "auth-key" },
		baseUrl: BASE_URL,
		authUrl: AUTH_URL,
		fetchImpl,
	});

	assert.deepEqual(
		models.map((model) => model.id),
		["GigaChat-3-Ultra", "GigaChat-2-Max", "GigaChat"],
	);
	assert.deepEqual(urls, [AUTH_URL, `${BASE_URL}/models`]);
	assert.equal(models[0]?.baseUrl, BASE_URL);
	assert.equal(models[2]?.contextWindow, 128_000);
	assert.equal(models[2]?.maxTokens, 8_192);
	assert.deepEqual(models[2]?.cost, { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 });
});

test("discoverModels keeps maintained metadata for the live catalog", async () => {
	const liveIds = [
		"GigaChat-3-Ultra",
		"GigaChat-2-Max",
		"GigaChat-2-Pro",
		"GigaChat-2",
		"GigaChat-3-Lightning",
		"GigaChat-3-Pro",
	];
	const { fetchImpl } = catalogFetch(liveIds.map((id) => ({ id, type: "chat" })));

	const models = await discoverModels({
		credential: { type: "api_key", key: "auth-key-live-catalog" },
		baseUrl: BASE_URL,
		authUrl: AUTH_URL,
		fetchImpl,
	});

	assert.deepEqual(
		models.map((model) => model.id),
		[
			"GigaChat-3-Ultra",
			"GigaChat-2-Max",
			"GigaChat-2-Pro",
			"GigaChat-2",
			"GigaChat-3-Pro",
			"GigaChat-3-Lightning",
		],
	);
	for (const model of models) {
		assert.doesNotMatch(model.name, /^GigaChat-3?-/, "maintained models carry readable names");
		assert.equal(model.contextWindow, 128_000);
		assert.equal(model.maxTokens, 8_192);
	}
});

test("discoverModels uses an environment access token without OAuth exchange", async () => {
	const variableNames = ["GIGACHAT_CREDENTIALS", "GIGACHAT_AUTHORIZATION_KEY", "GIGACHAT_ACCESS_TOKEN"] as const;
	const previous = Object.fromEntries(variableNames.map((name) => [name, process.env[name]]));
	for (const name of variableNames) delete process.env[name];
	process.env.GIGACHAT_ACCESS_TOKEN = "ready-token";
	const { urls, fetchImpl } = catalogFetch([{ id: "GigaChat-2-Max", type: "chat" }]);
	try {
		await discoverModels({ baseUrl: BASE_URL, authUrl: AUTH_URL, fetchImpl });
		assert.deepEqual(urls, [`${BASE_URL}/models`]);
	} finally {
		for (const name of variableNames) {
			const value = previous[name];
			if (value === undefined) delete process.env[name];
			else process.env[name] = value;
		}
	}
});

test("discoverModels reuses the credential pi resolved for a catalog refresh", async () => {
	const { fetchImpl, requests } = recordingFetch((url) =>
		url.includes("/oauth")
			? jsonResponse({ access_token: "unused", expires_at: Math.floor(Date.now() / 1000) + 1800 })
			: jsonResponse({ object: "list", data: [{ id: "GigaChat-2-Max", type: "chat" }] }));

	const token = "resolved-access-token";
	const models = await discoverModels({
		credential: {
			type: "api_key",
			key: token,
			env: { GIGACHAT_API_SCOPE: "GIGACHAT_API_PERS", GIGACHAT_RESOLVED_ACCESS_TOKEN: "1" },
		},
		baseUrl: BASE_URL,
		authUrl: AUTH_URL,
		fetchImpl,
	});

	assert.deepEqual(requests.map((request) => request.url), [`${BASE_URL}/models`]);
	assert.equal(requests[0]?.headers.get("authorization"), `Bearer ${token}`);
	assert.deepEqual(models.map((model) => model.id), ["GigaChat-2-Max"]);
});

test("a resolved credential refreshes the catalog without re-exchanging the token", async () => {
	clearTokenCache();
	const { fetchImpl, requests } = recordingFetch((url) => {
		if (url.includes("/oauth")) {
			return jsonResponse({ access_token: "access-token", expires_at: Math.floor(Date.now() / 1000) + 1800 });
		}
		return jsonResponse({
			object: "list",
			data: [
				{ id: "GigaChat-2-Max", type: "chat" },
				{ id: "GigaChat-3-Pro", type: "chat" },
			],
		});
	});

	const auth = createGigaChatAuth({ authUrl: AUTH_URL, fetchImpl });
	const ctx = {
		env: async (name: string) => (name === "GIGACHAT_CREDENTIALS" ? "authorization-key" : undefined),
		fileExists: async () => false,
	};
	const resolved = await auth.resolve({ ctx, signal: new AbortController().signal });
	assert.ok(resolved);

	const models = await discoverModels({
		credential: { type: "api_key", key: resolved.auth.apiKey ?? "", ...(resolved.env ? { env: resolved.env } : {}) },
		baseUrl: BASE_URL,
		authUrl: AUTH_URL,
		fetchImpl,
	});

	assert.deepEqual(
		requests.map((request) => request.url),
		[AUTH_URL, `${BASE_URL}/models`],
		"the token must not be sent back to the OAuth endpoint",
	);
	assert.deepEqual(requests.map((request) => request.headers.get("authorization")), [
		"Basic authorization-key",
		"Bearer access-token",
	]);
	assert.deepEqual(models.map((model) => model.id), ["GigaChat-2-Max", "GigaChat-3-Pro"]);
});

test("discoverModels reports a rejected resolved token as a discovery failure", async () => {
	const { fetchImpl, requests } = recordingFetch((url) =>
		url.includes("/oauth")
			? jsonResponse({ access_token: "unused", expires_at: Math.floor(Date.now() / 1000) + 1800 })
			: new Response("unauthorized", { status: 401, statusText: "Unauthorized" }));

	let failure: Error | undefined;
	try {
		await discoverModels({
			credential: { type: "api_key", key: "expired-token", env: { GIGACHAT_RESOLVED_ACCESS_TOKEN: "1" } },
			baseUrl: BASE_URL,
			authUrl: AUTH_URL,
			fetchImpl,
		});
	} catch (error) {
		failure = error as Error;
	}

	assert.match(failure?.message ?? "", /GigaChat model discovery failed \(401 Unauthorized\)/);
	assert.doesNotMatch(failure?.message ?? "", /token request failed/);
	assert.deepEqual(requests.map((request) => request.url), [`${BASE_URL}/models`]);
});

test("discoverModels sends the configured user agent", async () => {
	let modelRequestUserAgent: string | null = null;
	let modelRequestAuthorization: string | null = null;
	let modelRequestAccept: string | null = null;
	const fetchImpl = (async (url: string | URL | Request, init?: RequestInit) => {
		if (String(url).includes("/oauth")) return jsonResponse({ access_token: "token", expires_at: Math.floor(Date.now() / 1000) + 1800 });
		const headers = new Headers(init?.headers);
		modelRequestUserAgent = headers.get("user-agent");
		modelRequestAuthorization = headers.get("authorization");
		modelRequestAccept = headers.get("accept");
		return jsonResponse({ data: [{ id: "GigaChat-2-Max", type: "chat" }] });
	}) as unknown as typeof globalThis.fetch;
	await discoverModels({
		credential: { type: "api_key", key: "auth-key-user-agent" },
		baseUrl: BASE_URL,
		authUrl: AUTH_URL,
		fetchImpl,
	});
	assert.equal(modelRequestUserAgent, USER_AGENT);
	assert.equal(modelRequestAuthorization, "Bearer token");
	assert.equal(modelRequestAccept, "application/json");
});

test("discoverModels sends a traceable request id", async () => {
	let modelRequestId: string | null = null;
	const fetchImpl = (async (url: string | URL | Request, init?: RequestInit) => {
		if (String(url).includes("/oauth")) {
			return jsonResponse({ access_token: "token", expires_at: Math.floor(Date.now() / 1000) + 1800 });
		}
		modelRequestId = new Headers(init?.headers).get("x-request-id");
		return jsonResponse({ data: [{ id: "GigaChat-2-Max", type: "chat" }] });
	}) as unknown as typeof globalThis.fetch;

	await discoverModels({
		credential: { type: "api_key", key: "auth-key-request-id" },
		baseUrl: BASE_URL,
		authUrl: AUTH_URL,
		fetchImpl,
	});

	assert.match(String(modelRequestId), /^[0-9a-f-]{36}$/i);
});

test("discoverModels preserves first-seen order and deduplicates unknown models", async () => {
	const { fetchImpl } = catalogFetch([
		{ id: "Custom-B", type: "chat" },
		{ id: "Custom-A", type: "chat" },
		{ id: "Custom-B:2.0", type: "chat" },
	]);
	const models = await discoverModels({
		credential: { type: "api_key", key: "auth-key-ordering" },
		baseUrl: BASE_URL,
		authUrl: AUTH_URL,
		fetchImpl,
	});
	assert.deepEqual(models.map((model) => model.id), ["Custom-B", "Custom-A"]);
	for (const model of models) {
		assert.equal(model.contextWindow, 128_000);
		assert.equal(model.maxTokens, 8_192);
	}
});

test("discoverModels includes valid model IDs without a type", async () => {
	const { fetchImpl } = catalogFetch([{ id: "Legacy-Chat" }]);
	const models = await discoverModels({
		credential: { type: "api_key", key: "auth-key-missing-type" },
		baseUrl: BASE_URL,
		authUrl: AUTH_URL,
		fetchImpl,
	});
	assert.deepEqual(models.map((model) => model.id), ["Legacy-Chat"]);
	assert.equal(models[0]?.contextWindow, 128_000);
	assert.equal(models[0]?.maxTokens, 8_192);
});

test("discoverModels normalizes a versioned known ID without its base entry", async () => {
	const { fetchImpl } = catalogFetch([{ id: "GigaChat-2-Max:2.0.28.2", type: "chat" }]);
	const models = await discoverModels({
		credential: { type: "api_key", key: "auth-key-versioned-known" },
		baseUrl: BASE_URL,
		authUrl: AUTH_URL,
		fetchImpl,
	});
	assert.deepEqual(models.map((model) => model.id), ["GigaChat-2-Max"]);
	assert.equal(models[0]?.name, "GigaChat 2 Max");
	assert.equal(models[0]?.contextWindow, 128_000);
	assert.equal(models[0]?.maxTokens, 8_192);
});

test("discoverModels removes version suffix after the first colon", async () => {
	const { fetchImpl } = catalogFetch([{ id: "Custom:preview:extra", type: "chat" }]);
	const models = await discoverModels({
		credential: { type: "api_key", key: "auth-key-multiple-colons" },
		baseUrl: BASE_URL,
		authUrl: AUTH_URL,
		fetchImpl,
	});
	assert.deepEqual(models.map((model) => model.id), ["Custom"]);
});

test("discoverModels trims whitespace around model IDs", async () => {
	const { fetchImpl } = catalogFetch([{ id: "  Custom-Chat  ", type: "chat" }]);
	const models = await discoverModels({
		credential: { type: "api_key", key: "auth-key-whitespace" },
		baseUrl: BASE_URL,
		authUrl: AUTH_URL,
		fetchImpl,
	});
	assert.deepEqual(models.map((model) => model.id), ["Custom-Chat"]);
	assert.equal(models[0]?.name, "Custom-Chat");
});

test("discoverModels excludes non-chat model types and IDs", async () => {
	const { fetchImpl } = catalogFetch([
		{ id: "GigaChat-2-Max", type: "chat" },
		{ id: "TextEmbeddings", type: "chat" },
		{ id: "GigaR-Preview", type: "chat" },
		{ id: "GigaCheck-1", type: "chat" },
		{ id: "other-model", type: "aicheck" },
	]);
	const models = await discoverModels({
		credential: { type: "api_key", key: "auth-key-filter-check" },
		baseUrl: BASE_URL,
		authUrl: AUTH_URL,
		fetchImpl,
	});
	assert.deepEqual(models.map((model) => model.id), ["GigaChat-2-Max"]);
});

test("discoverModels stops before fetching models when already aborted", async () => {
	const { fetchImpl, urls } = catalogFetch([{ id: "GigaChat-2-Max", type: "chat" }]);
	const options = {
		credential: { type: "api_key" as const, key: "auth-key-abort-preflight" },
		baseUrl: BASE_URL,
		authUrl: AUTH_URL,
		fetchImpl,
	};
	await discoverModels(options);
	const previousRequestCount = urls.length;
	const controller = new AbortController();
	controller.abort();
	await assert.rejects(discoverModels({ ...options, signal: controller.signal }), { name: "AbortError" });
	assert.equal(urls.length, previousRequestCount);
});

test("discoverModels normalizes trailing slashes in the request URL", async () => {
	const { fetchImpl, urls } = catalogFetch([{ id: "GigaChat-2-Max", type: "chat" }]);
	await discoverModels({
		credential: { type: "api_key", key: "auth-key-trailing-slash" },
		baseUrl: `${BASE_URL}///`,
		authUrl: AUTH_URL,
		fetchImpl,
	});
	assert.deepEqual(urls, [AUTH_URL, `${BASE_URL}/models`]);
});

test("discoverModels ignores entries without string IDs", async () => {
	const { fetchImpl } = catalogFetch([null, {}, { id: 42 }, { id: "" }, { id: "GigaChat-2-Max", type: "chat" }]);
	const models = await discoverModels({
		credential: { type: "api_key", key: "auth-key" },
		baseUrl: BASE_URL,
		authUrl: AUTH_URL,
		fetchImpl,
	});
	assert.deepEqual(models.map((model) => model.id), ["GigaChat-2-Max"]);
});

test("discoverModels propagates transport errors from the models endpoint", async () => {
	const networkError = new Error("connection reset");
	const fetchImpl = (async (url: string | URL | Request) => {
		if (String(url).includes("/oauth")) {
			return jsonResponse({ access_token: "token", expires_at: Math.floor(Date.now() / 1000) + 1800 });
		}
		throw networkError;
	}) as unknown as typeof globalThis.fetch;

	await assert.rejects(
		discoverModels({
			credential: { type: "api_key", key: "auth-key-transport-error" },
			baseUrl: BASE_URL,
			authUrl: AUTH_URL,
			fetchImpl,
		}),
		(error: Error) => error === networkError,
	);
});

test("discoverModels reports HTTP failures from the models endpoint", async () => {
	const fetchImpl = (async (url: string | URL | Request) =>
		String(url).includes("/oauth")
			? jsonResponse({ access_token: "token", expires_at: Math.floor(Date.now() / 1000) + 1800 })
			: new Response("unavailable", { status: 503, statusText: "Service Unavailable" })) as unknown as typeof globalThis.fetch;

	await assert.rejects(
		discoverModels({ credential: { type: "api_key", key: "auth-key" }, baseUrl: BASE_URL, authUrl: AUTH_URL, fetchImpl }),
		/GigaChat model discovery failed \(503 Service Unavailable\)/,
	);
});

test("discoverModels propagates aborts during the models request", async () => {
	const controller = new AbortController();
	const fetchImpl = (async (url: string | URL | Request) => {
		if (String(url).includes("/oauth")) {
			return jsonResponse({ access_token: "token", expires_at: Math.floor(Date.now() / 1000) + 1800 });
		}
		controller.abort();
		throw controller.signal.reason;
	}) as unknown as typeof globalThis.fetch;
	await assert.rejects(
		discoverModels({
			credential: { type: "api_key", key: "auth-key-abort-during-models" },
			baseUrl: BASE_URL,
			authUrl: AUTH_URL,
			fetchImpl,
			signal: controller.signal,
		}),
		{ name: "AbortError" },
	);
});

test("discoverModels reports malformed JSON from the models endpoint", async () => {
	const fetchImpl = (async (url: string | URL | Request) =>
		String(url).includes("/oauth")
			? jsonResponse({ access_token: "token", expires_at: Math.floor(Date.now() / 1000) + 1800 })
			: new Response("{invalid", { status: 200 })) as unknown as typeof globalThis.fetch;

	await assert.rejects(
		discoverModels({ credential: { type: "api_key", key: "auth-key" }, baseUrl: BASE_URL, authUrl: AUTH_URL, fetchImpl }),
		/GigaChat model discovery returned invalid JSON/,
	);
});

test("discoverModels falls back when catalog data is not an array", async () => {
	const { fetchImpl } = stubFetch((url) => url.includes("/oauth")
		? jsonResponse({ access_token: "token", expires_at: Math.floor(Date.now() / 1000) + 1800 })
		: jsonResponse({ data: { id: "GigaChat-2-Max" } }));
	const models = await discoverModels({
		credential: { type: "api_key", key: "auth-key" },
		baseUrl: BASE_URL,
		authUrl: AUTH_URL,
		fetchImpl,
	});
	assert.deepEqual(models.map((model) => model.id), KNOWN_MODELS.map((model) => model.id));
});

test("discoverModels falls back when catalog data is null", async () => {
	const { fetchImpl } = stubFetch((url) => url.includes("/oauth")
		? jsonResponse({ access_token: "token", expires_at: Math.floor(Date.now() / 1000) + 1800 })
		: jsonResponse({ data: null }));
	const models = await discoverModels({
		credential: { type: "api_key", key: "auth-key-null-catalog" },
		baseUrl: BASE_URL,
		authUrl: AUTH_URL,
		fetchImpl,
	});
	assert.deepEqual(models.map((model) => model.id), KNOWN_MODELS.map((model) => model.id));
});

test("discoverModels falls back to the documented catalog on an empty answer", async () => {
	const { fetchImpl } = catalogFetch([]);
	const models = await discoverModels({
		credential: { type: "api_key", key: "auth-key" },
		baseUrl: BASE_URL,
		authUrl: AUTH_URL,
		fetchImpl,
	});
	assert.equal(models.length, KNOWN_MODELS.length);
});

test("discoverModels reports missing configuration", async () => {
	await assert.rejects(
		discoverModels({
			baseUrl: BASE_URL,
			authUrl: AUTH_URL,
			fetchImpl: stubFetch(() => jsonResponse({})).fetchImpl,
		}),
		/GIGACHAT_CREDENTIALS/,
	);
});

test("provider refresh fetches and publishes discovered models", async () => {
	const { urls, fetchImpl } = catalogFetch([{ id: "GigaChat-2-Max", type: "chat" }, { id: "New-Model", type: "chat" }]);
	const provider = createGigaChatProvider({ baseUrl: BASE_URL, authUrl: AUTH_URL, fetchImpl });
	const context = {
		allowNetwork: true,
		signal: new AbortController().signal,
		credential: { type: "api_key", key: "provider-refresh-key" },
		publish: async (event: { update?: () => void }) => {
			event.update?.();
			return true;
		},
	};
	const refreshModels = provider.refreshModels;
	assert.ok(refreshModels);
	await refreshModels(context as unknown as Parameters<NonNullable<typeof refreshModels>>[0]);
	assert.deepEqual(urls, [AUTH_URL, `${BASE_URL}/models`]);
	assert.ok(provider.getModels().some((model) => model.id === "New-Model"));
	const getAllModels = provider.getAllModels;
	assert.ok(getAllModels);
	assert.ok(getAllModels().some((model) => model.id === "New-Model"));
});

test("provider refresh stops when stored-model publication is declined", async () => {
	let fetchCalls = 0;
	const provider = createGigaChatProvider({
		fetchImpl: (async () => {
			fetchCalls += 1;
			return jsonResponse({});
		}) as unknown as typeof globalThis.fetch,
	});
	const refreshModels = provider.refreshModels;
	assert.ok(refreshModels);
	await refreshModels({
		stored: { models: [] },
		allowNetwork: true,
		signal: new AbortController().signal,
		publish: async () => false,
	} as unknown as Parameters<typeof refreshModels>[0]);
	assert.equal(fetchCalls, 0);
});

test("provider refresh publishes stored models before network refresh", async () => {
	const events: string[] = [];
	const fetchImpl = (async (url: string | URL | Request) => {
		events.push(String(url).includes("/oauth") ? "oauth" : "models");
		return String(url).includes("/oauth")
			? jsonResponse({ access_token: "token", expires_at: Math.floor(Date.now() / 1000) + 1800 })
			: jsonResponse({ data: [{ id: "GigaChat-2-Max", type: "chat" }] });
	}) as unknown as typeof globalThis.fetch;
	const provider = createGigaChatProvider({ baseUrl: BASE_URL, authUrl: AUTH_URL, fetchImpl });
	const refreshModels = provider.refreshModels;
	assert.ok(refreshModels);
	await refreshModels({
		stored: { models: [] },
		allowNetwork: true,
		signal: new AbortController().signal,
		credential: { type: "api_key", key: "provider-restore-key" },
		publish: async (event: { persist?: unknown; update?: () => void }) => {
			events.push(event.persist ? "refresh-publish" : "restore-publish");
			event.update?.();
			return true;
		},
	} as unknown as Parameters<typeof refreshModels>[0]);
	assert.deepEqual(events, ["restore-publish", "oauth", "models", "refresh-publish"]);
});

test("provider refresh skips network access when disabled", async () => {
	let fetchCalls = 0;
	const provider = createGigaChatProvider({
		fetchImpl: (async () => {
			fetchCalls += 1;
			return jsonResponse({});
		}) as unknown as typeof globalThis.fetch,
	});
	const refreshModels = provider.refreshModels;
	assert.ok(refreshModels);
	await refreshModels({
		allowNetwork: false,
		signal: new AbortController().signal,
		publish: async () => true,
	} as unknown as Parameters<typeof refreshModels>[0]);
	assert.equal(fetchCalls, 0);
});

test("default extension registers the GigaChat provider", () => {
	let registered: unknown;
	const commands: string[] = [];
	const tools: string[] = [];
	gigachat({
		registerProvider: (provider: unknown) => { registered = provider; },
		registerEntryRenderer: () => {},
		registerCommand: (name: string) => { commands.push(name); },
		registerTool: (tool: { name: string }) => { tools.push(tool.name); },
		on: () => {},
		getActiveTools: () => [],
		getAllTools: () => [],
		setActiveTools: () => {},
	} as unknown as Parameters<typeof gigachat>[0]);
	assert.ok(registered);
	assert.equal((registered as { id: string }).id, "gigachat");
	assert.deepEqual(commands, ["gigachat-image"]);
	assert.deepEqual(tools, ["gigachat_image"]);
});

test("createGigaChatProvider registers auth, models and the chat implementation", () => {
	const provider = createGigaChatProvider({ baseUrl: "https://proxy.example/v1", authUrl: AUTH_URL });

	assert.equal(provider.id, "gigachat");
	assert.equal(provider.name, "GigaChat");
	assert.equal(provider.baseUrl, "https://proxy.example/v1");
	assert.ok(provider.auth.apiKey, "Authorization-key auth is required for /login");
	assert.equal(provider.auth.apiKey?.name, "GigaChat Authorization key");
	assert.equal(provider.getModels().length, KNOWN_MODELS.length);
	assert.equal(provider.getModels()[0]?.baseUrl, "https://proxy.example/v1");
});

test("createGigaChatProvider lists the image model next to the chat models", () => {
	const provider = createGigaChatProvider({ baseUrl: "https://proxy.example/v1", authUrl: AUTH_URL });
	const getAllModels = provider.getAllModels;
	assert.ok(getAllModels);
	const image = getAllModels().find((model) => model.type === "image");

	assert.ok(image);
	assert.equal(image.id, "GigaChat-Image");
	assert.equal(image.provider, "gigachat");
	assert.equal(image.api, "gigachat-images");
	assert.equal(image.baseUrl, "https://proxy.example/v1");
	assert.deepEqual(image.output, ["image"]);
	assert.deepEqual(image.input, ["text", "image"]);
	assert.deepEqual(image.cost, { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 });
	assert.deepEqual(image.inputLimits, {
		images: { maxPerMessage: 1, maxPerRequest: 10, resize: { maxBytes: 15 * 1024 * 1024 } },
	});

	// /model is fed by getModels(), which must stay chat-only.
	assert.equal(provider.getModels().length, KNOWN_MODELS.length);
	assert.equal(typeof provider.generateImages, "function", "the image implementation is registered");
});