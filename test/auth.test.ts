/**
 * Tests for Authorization-key handling and access-token management.
 */

import assert from "node:assert/strict";
import test from "node:test";

import {
	clearTokenCache,
	createGigaChatAuth,
	extractErrorMessage,
	getAccessToken,
	normalizeAuthorizationKey,
	requestAccessToken,
	resolveKey,
} from "../src/auth.ts";

const AUTH_URL = "https://auth.example/api/v2/oauth";

function jsonResponse(body: unknown, init: ResponseInit = {}): Response {
	return new Response(JSON.stringify(body), {
		status: 200,
		headers: { "Content-Type": "application/json" },
		...init,
	});
}

test("extractErrorMessage caps raw error details at 2,000 characters", () => {
	assert.equal(extractErrorMessage("x".repeat(2_500))?.length, 2_000);
	assert.equal(extractErrorMessage('{"error":{"message":42}}'), '{"error":{"message":42}}');
});

test("normalizeAuthorizationKey accepts console values and header forms", () => {
	assert.equal(normalizeAuthorizationKey("  MDEyMzQ1Njc4OTBhYmNkZWY=  "), "MDEyMzQ1Njc4OTBhYmNkZWY=");
	assert.equal(normalizeAuthorizationKey("Basic MDEyMzQ1Njc4OTBhYmNkZWY="), "MDEyMzQ1Njc4OTBhYmNkZWY=");
	assert.equal(normalizeAuthorizationKey("Authorization: Basic MDEyMzQ1Njc4OTBhYmNkZWY="), "MDEyMzQ1Njc4OTBhYmNkZWY=");
	assert.equal(normalizeAuthorizationKey("Bearer MDEyMzQ1Njc4OTBhYmNkZWY="), "MDEyMzQ1Njc4OTBhYmNkZWY=");
	assert.equal(normalizeAuthorizationKey('Basic "MDEyMzQ1Njc4OTBhYmNkZWY="'), "MDEyMzQ1Njc4OTBhYmNkZWY=");
	assert.equal(normalizeAuthorizationKey('"Basic MDEyMzQ1Njc4OTBhYmNkZWY="'), "MDEyMzQ1Njc4OTBhYmNkZWY=");
	assert.equal(normalizeAuthorizationKey('"MDEyMzQ1Njc4OTBhYmNkZWY="'), "MDEyMzQ1Njc4OTBhYmNkZWY=");
});

test("resolveKey prefers the stored credential over the environment", async () => {
	const env: Record<string, string> = {
		GIGACHAT_CREDENTIALS: "env-key",
		GIGACHAT_SCOPE: "GIGACHAT_API_CORP",
	};
	const readEnv = async (name: string): Promise<string | undefined> => env[name];

	const stored = await resolveKey({
		credential: { type: "api_key", key: "stored-key", env: { GIGACHAT_API_SCOPE: "GIGACHAT_API_B2B" } },
		readEnv,
	});
	assert.deepEqual(stored, { authorizationKey: "stored-key", scope: "GIGACHAT_API_B2B", source: "stored Authorization key" });

	const fromEnvironment = await resolveKey({ credential: undefined, readEnv });
	assert.deepEqual(fromEnvironment, {
		authorizationKey: "env-key",
		scope: "GIGACHAT_API_CORP",
		source: "GIGACHAT_CREDENTIALS",
	});

	assert.equal(await resolveKey({ credential: undefined, readEnv: async () => undefined }), undefined);
});

test("resolveKey treats a marked credential key as a resolved access token", async () => {
	const readEnv = async (): Promise<string | undefined> => undefined;

	const marked = await resolveKey({
		credential: {
			type: "api_key",
			key: "access-token",
			env: { GIGACHAT_API_SCOPE: "GIGACHAT_API_PERS", GIGACHAT_RESOLVED_ACCESS_TOKEN: "1" },
		},
		readEnv,
	});
	assert.deepEqual(marked, { accessToken: "access-token", scope: "GIGACHAT_API_PERS", source: "resolved GigaChat access token" });

	const unmarked = await resolveKey({
		credential: { type: "api_key", key: "auth-key", env: { GIGACHAT_API_SCOPE: "GIGACHAT_API_PERS" } },
		readEnv,
	});
	assert.deepEqual(unmarked, { authorizationKey: "auth-key", scope: "GIGACHAT_API_PERS", source: "stored Authorization key" });
});

test("resolveKey ignores the resolved-token marker when the credential carries no key", async () => {
	const readEnv = async (name: string): Promise<string | undefined> =>
		name === "GIGACHAT_CREDENTIALS" ? "env-key" : undefined;

	const resolved = await resolveKey({
		credential: { type: "api_key", key: "   ", env: { GIGACHAT_RESOLVED_ACCESS_TOKEN: "1" } },
		readEnv,
	});
	assert.deepEqual(resolved, { authorizationKey: "env-key", scope: "GIGACHAT_API_PERS", source: "GIGACHAT_CREDENTIALS" });
});

test("resolveKey skips whitespace-only primary credentials", async () => {
	const env = { GIGACHAT_CREDENTIALS: "   ", GIGACHAT_AUTHORIZATION_KEY: "alias-key" };
	const resolved = await resolveKey({ readEnv: async (name) => env[name as keyof typeof env] });
	assert.equal(resolved?.authorizationKey, "alias-key");
	assert.equal(resolved?.source, "GIGACHAT_AUTHORIZATION_KEY");
});

test("resolveKey accepts the Authorization-key environment alias", async () => {
	const resolved = await resolveKey({
		readEnv: async (name) => name === "GIGACHAT_AUTHORIZATION_KEY" ? "alias-key" : undefined,
	});
	assert.deepEqual(resolved, {
		authorizationKey: "alias-key",
		scope: "GIGACHAT_API_PERS",
		source: "GIGACHAT_AUTHORIZATION_KEY",
	});
});

test("resolveKey ignores whitespace-only ready-made access tokens", async () => {
	const resolved = await resolveKey({ readEnv: async (name) => name === "GIGACHAT_ACCESS_TOKEN" ? "   " : undefined });
	assert.equal(resolved, undefined);
});

test("resolveKey trims a ready-made access token", async () => {
	const env: Record<string, string> = { GIGACHAT_ACCESS_TOKEN: "  token-value  " };
	const resolved = await resolveKey({ readEnv: async (name) => env[name] });
	assert.deepEqual(resolved, { accessToken: "token-value", scope: "GIGACHAT_API_PERS", source: "GIGACHAT_ACCESS_TOKEN" });
});

test("requestAccessToken sends the documented headers and parses seconds", async () => {
	clearTokenCache();
	let captured: { url: string; headers: Headers; body: string } | undefined;
	const fetchImpl = (async (url: string | URL | Request, init?: RequestInit) => {
		captured = {
			url: String(url),
			headers: new Headers(init?.headers),
			body: String(init?.body ?? ""),
		};
		return jsonResponse({ access_token: "token", expires_at: 1_700_000_000 });
	}) as unknown as typeof globalThis.fetch;

	const token = await requestAccessToken({
		authorizationKey: "auth-key",
		scope: "GIGACHAT_API_PERS",
		authUrl: AUTH_URL,
		fetchImpl,
	});

	assert.equal(token.accessToken, "token");
	assert.equal(token.expiresAt, 1_700_000_000_000);
	assert.equal(captured?.url, AUTH_URL);
	assert.equal(captured?.headers.get("authorization"), "Basic auth-key");
	assert.match(captured?.headers.get("rquid") ?? "", /^[0-9a-f-]{36}$/);
	assert.match(captured?.headers.get("content-type") ?? "", /application\/x-www-form-urlencoded/);
	assert.equal(new URLSearchParams(captured?.body).get("scope"), "GIGACHAT_API_PERS");
});

test("requestAccessToken does not fetch when already aborted", async () => {
	const controller = new AbortController();
	controller.abort();
	let calls = 0;
	const fetchImpl = (async () => {
		calls += 1;
		return jsonResponse({ access_token: "unexpected" });
	}) as unknown as typeof globalThis.fetch;
	await assert.rejects(
		requestAccessToken({
			authorizationKey: "auth-key",
			scope: "GIGACHAT_API_PERS",
			authUrl: AUTH_URL,
			fetchImpl,
			signal: controller.signal,
		}),
		{ name: "AbortError" },
	);
	assert.equal(calls, 0);
});

test("requestAccessToken generates a unique RqUID for every exchange", async () => {
	const requestIds: string[] = [];
	const fetchImpl = (async (_url: string | URL | Request, init?: RequestInit) => {
		requestIds.push(new Headers(init?.headers).get("rquid") ?? "");
		return jsonResponse({ access_token: "token" });
	}) as unknown as typeof globalThis.fetch;
	const options = { authorizationKey: "auth-key", scope: "GIGACHAT_API_PERS" as const, authUrl: AUTH_URL, fetchImpl };
	await requestAccessToken(options);
	await requestAccessToken(options);
	assert.match(requestIds[0] ?? "", /^[0-9a-f-]{36}$/);
	assert.notEqual(requestIds[0], requestIds[1]);
});

test("requestAccessToken uses the documented fallback token lifetime", async () => {
	clearTokenCache();
	const before = Date.now();
	const fetchImpl = (async () => jsonResponse({ access_token: "token" })) as unknown as typeof globalThis.fetch;
	const token = await requestAccessToken({
		authorizationKey: "auth-key",
		scope: "GIGACHAT_API_PERS",
		authUrl: AUTH_URL,
		fetchImpl,
	});
	assert.ok(token.expiresAt >= before + 30 * 60_000);
	assert.ok(token.expiresAt <= Date.now() + 30 * 60_000);
});

test("requestAccessToken preserves millisecond expiry timestamps", async () => {
	clearTokenCache();
	const expiresAt = 1_700_000_000_000;
	const fetchImpl = (async () => jsonResponse({ access_token: "token", expires_at: expiresAt })) as unknown as typeof globalThis.fetch;
	const token = await requestAccessToken({
		authorizationKey: "auth-key",
		scope: "GIGACHAT_API_PERS",
		authUrl: AUTH_URL,
		fetchImpl,
	});
	assert.equal(token.expiresAt, expiresAt);
});

test("requestAccessToken reports malformed JSON response bodies clearly", async () => {
	const fetchImpl = (async () => new Response("{invalid", { status: 200 })) as unknown as typeof globalThis.fetch;
	await assert.rejects(
		requestAccessToken({ authorizationKey: "auth-key", scope: "GIGACHAT_API_PERS", authUrl: AUTH_URL, fetchImpl }),
		/GigaChat token request returned a body that is not JSON/,
	);
});

test("requestAccessToken rejects a successful response with an empty access token", async () => {
	const fetchImpl = (async () => jsonResponse({ access_token: "", expires_at: 1_700_000_000 })) as unknown as typeof globalThis.fetch;
	await assert.rejects(
		requestAccessToken({ authorizationKey: "auth-key", scope: "GIGACHAT_API_PERS", authUrl: AUTH_URL, fetchImpl }),
		/GigaChat token response did not contain access_token/,
	);
});

test("requestAccessToken rejects whitespace-only access tokens", async () => {
	const fetchImpl = (async () => jsonResponse({ access_token: "   " })) as unknown as typeof globalThis.fetch;
	await assert.rejects(
		requestAccessToken({ authorizationKey: "auth-key", scope: "GIGACHAT_API_PERS", authUrl: AUTH_URL, fetchImpl }),
		/GigaChat token response did not contain access_token/,
	);
});

test("requestAccessToken reports rejected keys with actionable hints", async () => {
	const fetchImpl = (async () =>
		jsonResponse({ detail: { message: "Invalid credentials" } }, { status: 401, statusText: "Unauthorized" })) as unknown as typeof globalThis.fetch;

	await assert.rejects(
		requestAccessToken({
			authorizationKey: "bad",
			scope: "GIGACHAT_API_B2B",
			authUrl: AUTH_URL,
			fetchImpl,
		}),
		(error: Error) => {
			assert.match(error.message, /401 Unauthorized/);
			assert.match(error.message, /Invalid credentials/);
			assert.match(error.message, /Authorization key/);
			assert.match(error.message, /client certificate/);
			return true;
		},
	);
});

test("requestAccessToken includes OAuth Retry-After guidance", async () => {
	const fetchImpl = (async () => new Response('{"error":"rate limited"}', {
		status: 429,
		headers: { "content-type": "application/json", "retry-after": "30" },
	})) as unknown as typeof globalThis.fetch;
	await assert.rejects(
		requestAccessToken({ authorizationKey: "limited", scope: "GIGACHAT_API_PERS", authUrl: AUTH_URL, fetchImpl }),
		/Retry after: 30/,
	);
});

test("sanitizes malformed OAuth Retry-After header values", async () => {
	const response = {
		ok: false,
		status: 429,
		statusText: "Too Many Requests",
		headers: { get: () => `30\r\nInjected: yes\t` },
		text: async () => "",
	};
	const fetchImpl = (async () => response) as unknown as typeof globalThis.fetch;
	await assert.rejects(
		requestAccessToken({ authorizationKey: "limited", scope: "GIGACHAT_API_PERS", authUrl: AUTH_URL, fetchImpl }),
		(error: Error) => {
			assert.match(error.message, /Retry after: 30 Injected: yes/);
			assert.doesNotMatch(error.message, /[\r\n\t]/);
			return true;
		},
	);
});

test("getAccessToken retries after a failed in-flight exchange", async () => {
	clearTokenCache();
	let calls = 0;
	const fetchImpl = (async () => {
		calls += 1;
		if (calls === 1) throw new Error("temporary network failure");
		return jsonResponse({ access_token: "retried-token", expires_at: Math.floor(Date.now() / 1000) + 1800 });
	}) as unknown as typeof globalThis.fetch;
	const options = { authorizationKey: "retry-key", scope: "GIGACHAT_API_PERS" as const, authUrl: AUTH_URL, fetchImpl };
	await assert.rejects(getAccessToken(options), /temporary network failure/);
	assert.equal((await getAccessToken(options)).accessToken, "retried-token");
	assert.equal(calls, 2);
});

test("getAccessToken caches tokens and deduplicates concurrent requests", async () => {
	clearTokenCache();
	let calls = 0;
	const fetchImpl = (async () => {
		calls += 1;
		return jsonResponse({ access_token: "cached", expires_at: Math.floor(Date.now() / 1000) + 1800 });
	}) as unknown as typeof globalThis.fetch;

	const options = { authorizationKey: "key", scope: "GIGACHAT_API_PERS" as const, authUrl: AUTH_URL, fetchImpl };
	const [first, second] = await Promise.all([getAccessToken(options), getAccessToken(options)]);
	const third = await getAccessToken(options);

	assert.equal(first.accessToken, "cached");
	assert.equal(second.accessToken, "cached");
	assert.equal(third.accessToken, "cached");
	assert.equal(calls, 1);
});
test("getAccessToken keeps cached tokens separate by API scope", async () => {
	clearTokenCache();
	let calls = 0;
	const fetchImpl = (async () => {
		calls += 1;
		return jsonResponse({ access_token: `scope-token-${calls}`, expires_at: Math.floor(Date.now() / 1000) + 1800 });
	}) as unknown as typeof globalThis.fetch;
	const base = { authorizationKey: "same-key", authUrl: AUTH_URL, fetchImpl };
	const personal = await getAccessToken({ ...base, scope: "GIGACHAT_API_PERS" });
	const business = await getAccessToken({ ...base, scope: "GIGACHAT_API_B2B" });
	assert.equal(personal.accessToken, "scope-token-1");
	assert.equal(business.accessToken, "scope-token-2");
	assert.equal(calls, 2);
});

test("getAccessToken refreshes a token inside the expiry safety margin", async () => {
	clearTokenCache();
	let calls = 0;
	const fetchImpl = (async () => {
		calls += 1;
		return jsonResponse({ access_token: `token-${calls}`, expires_at: Math.floor(Date.now() / 1000) + 30 });
	}) as unknown as typeof globalThis.fetch;
	const options = { authorizationKey: "near-expiry", scope: "GIGACHAT_API_PERS" as const, authUrl: AUTH_URL, fetchImpl };

	const first = await getAccessToken(options);
	const second = await getAccessToken(options);
	assert.equal(first.accessToken, "token-1");
	assert.equal(second.accessToken, "token-2");
	assert.equal(calls, 2);
});

test("login rejects an empty Authorization key before OAuth", async () => {
	clearTokenCache();
	const auth = createGigaChatAuth({
		authUrl: AUTH_URL,
		fetchImpl: (async () => { throw new Error("OAuth must not be called"); }) as unknown as typeof globalThis.fetch,
	});
	assert.ok(auth.login);
	const answers = ["GIGACHAT_API_PERS", "   "];
	await assert.rejects(
		auth.login({
			signal: new AbortController().signal,
			prompt: async () => answers.shift() ?? "",
			notify: () => {},
		} as unknown as Parameters<NonNullable<typeof auth.login>>[0]),
		/No Authorization key was provided/,
	);
});

test("login prompts for the scope and key, then stores them", async () => {
	clearTokenCache();
	const auth = createGigaChatAuth({
		authUrl: AUTH_URL,
		fetchImpl: (async () =>
			jsonResponse({ access_token: "token", expires_at: Math.floor(Date.now() / 1000) + 1800 })) as unknown as typeof globalThis.fetch,
	});
	assert.ok(auth.login);

	const prompts: unknown[] = [];
	const notices: string[] = [];
	const answers = ["GIGACHAT_API_B2B", "Basic a2V5LXNlY3JldA=="];
	const credential = await auth.login(
		{
			signal: new AbortController().signal,
			prompt: async (prompt: { type: string }) => {
				prompts.push(prompt.type);
				return answers.shift() ?? "";
			},
			notify: (event: { type: string }) => {
				notices.push(event.type);
			},
		} as unknown as Parameters<NonNullable<typeof auth.login>>[0],
	);

	assert.deepEqual(prompts, ["select", "secret"]);
	assert.deepEqual(credential, {
		type: "api_key",
		key: "a2V5LXNlY3JldA==",
		env: { GIGACHAT_API_SCOPE: "GIGACHAT_API_B2B" },
	});
	assert.ok(notices.includes("progress"));
	assert.ok(notices.includes("info"));
});

test("check reports configuration without touching the network", async () => {
	const auth = createGigaChatAuth({
		authUrl: AUTH_URL,
		fetchImpl: (async () => {
			throw new Error("network must not be used");
		}) as unknown as typeof globalThis.fetch,
	});
	assert.ok(auth.check);

	const ctx = { env: async (name: string) => (name === "GIGACHAT_CREDENTIALS" ? "key" : undefined), fileExists: async () => false };
	const status = await auth.check({ ctx, signal: new AbortController().signal });
	assert.deepEqual(status, { type: "api_key", source: "GIGACHAT_CREDENTIALS" });
});

test("resolve exchanges the Authorization key for a request token", async () => {
	clearTokenCache();
	let calls = 0;
	const auth = createGigaChatAuth({
		authUrl: AUTH_URL,
		fetchImpl: (async () => {
			calls += 1;
			return jsonResponse({ access_token: "access-token", expires_at: Math.floor(Date.now() / 1000) + 1800 });
		}) as unknown as typeof globalThis.fetch,
	});

	const env: Record<string, string> = { GIGACHAT_CREDENTIALS: "auth-key" };
	const ctx = { env: async (name: string) => env[name], fileExists: async () => false };
	const first = await auth.resolve({ ctx, signal: new AbortController().signal });
	const second = await auth.resolve({ ctx, signal: new AbortController().signal });

	assert.deepEqual(first?.auth, { apiKey: "access-token" });
	assert.equal(first?.env?.GIGACHAT_API_SCOPE, "GIGACHAT_API_PERS");
	assert.equal(first?.env?.GIGACHAT_RESOLVED_ACCESS_TOKEN, "1");
	assert.match(first?.source ?? "", /GigaChat access token/);
	assert.deepEqual(second?.auth, { apiKey: "access-token" });
	assert.equal(second?.env?.GIGACHAT_RESOLVED_ACCESS_TOKEN, "1");
	assert.equal(calls, 1);
});

test("resolve reuses a marked credential without a second exchange", async () => {
	clearTokenCache();
	let calls = 0;
	const auth = createGigaChatAuth({
		authUrl: AUTH_URL,
		fetchImpl: (async () => {
			calls += 1;
			return jsonResponse({ access_token: "fresh-token", expires_at: Math.floor(Date.now() / 1000) + 1800 });
		}) as unknown as typeof globalThis.fetch,
	});

	const credential = {
		type: "api_key" as const,
		key: "resolved-token",
		env: { GIGACHAT_API_SCOPE: "GIGACHAT_API_B2B", GIGACHAT_RESOLVED_ACCESS_TOKEN: "1" },
	};
	const ctx = { env: async () => undefined, fileExists: async () => false };
	const result = await auth.resolve({ ctx, credential, signal: new AbortController().signal });

	assert.deepEqual(result?.auth, { apiKey: "resolved-token" });
	assert.equal(result?.env?.GIGACHAT_API_SCOPE, "GIGACHAT_API_B2B");
	assert.equal(result?.env?.GIGACHAT_RESOLVED_ACCESS_TOKEN, "1");
	assert.equal(calls, 0);
});
