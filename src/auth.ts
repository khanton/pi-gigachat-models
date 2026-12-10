/**
 * GigaChat authentication.
 *
 * GigaChat issues short-lived access tokens (30 minutes) that are derived from
 * a long-lived Authorization key. The Authorization key is the Base64-encoded
 * `client_id:client_secret` pair from the GigaChat API console and is sent as
 * `Authorization: Basic <key>` to the OAuth endpoint.
 *
 * The Authorization key is what `/login gigachat` stores. It is exchanged for
 * an access token on demand, and the token is cached in memory until shortly
 * before it expires.
 */

import type { ApiKeyAuth, ApiKeyCredential, AuthResult } from "@earendil-works/pi-ai";

import {
	CREDENTIAL_RESOLVED_TOKEN_KEY,
	CREDENTIAL_RESOLVED_TOKEN_VALUE,
	CREDENTIAL_SCOPE_KEY,
	DEFAULT_AUTH_URL,
	DEFAULT_SCOPE,
	ENV,
	type GigaChatScope,
	isGigaChatScope,
	SCOPES,
	USER_AGENT,
} from "./constants.ts";
import { isTlsTrustError, withGigaChatTrust } from "./tls.ts";

/** Safety margin applied before the reported token expiry. */
const EXPIRY_MARGIN_MS = 60_000;

/** Assumed token lifetime when the service omits `expires_at` (documented: 30 minutes). */
const FALLBACK_TTL_MS = 30 * 60_000;

export interface AccessToken {
	accessToken: string;
	/** Unix timestamp in milliseconds. */
	expiresAt: number;
}

export interface TokenRequestOptions {
	authorizationKey: string;
	scope: GigaChatScope;
	authUrl?: string;
	signal?: AbortSignal;
	fetchImpl?: typeof globalThis.fetch;
}

export interface KeyResolution {
	/** Authorization key that can be exchanged for an access token. */
	authorizationKey?: string;
	/** Ready-made access token, when the environment provides one. */
	accessToken?: string;
	scope: GigaChatScope;
	/** Human-readable origin of the credential, for status output. */
	source: string;
}

interface CacheEntry {
	accessToken: string;
	expiresAt: number;
}

const tokenCache = new Map<string, CacheEntry>();
const inflightTokens = new Map<string, Promise<AccessToken>>();

/** Drop every cached access token. Used by tests and by `logout`-style flows. */
export function clearTokenCache(): void {
	tokenCache.clear();
	inflightTokens.clear();
}

/**
 * Accept the value exactly as copied from the console, but tolerate a full
 * `Basic ...` header, a stray `Bearer ...` prefix, surrounding quotes and
 * whitespace that survive a copy/paste.
 */
export function normalizeAuthorizationKey(raw: string): string {
	let value = raw.trim();
	while (true) {
		const previous = value;
		value = value.replace(/^authorization:\s*/i, "").replace(/^(?:basic|bearer)\s+/i, "").trim();
		if ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'"))) {
			value = value.slice(1, -1).trim();
		}
		if (value === previous) return value;
	}
}

/** Read process environment variables with a promise-shaped interface. */
export function readProcessEnv(name: string): Promise<string | undefined> {
	const value = process.env[name];
	return Promise.resolve(value && value.length > 0 ? value : undefined);
}

/**
 * Locate the Authorization key (or a ready-made access token) for a request.
 *
 * A stored credential wins over environment variables so that an explicit
 * `/login` is never silently overridden. A credential marked by
 * {@link CREDENTIAL_RESOLVED_TOKEN_KEY} carries an access token that this module
 * already derived, so its key is used as-is instead of being exchanged again.
 */
export async function resolveKey(options: {
	credential?: ApiKeyCredential;
	readEnv: (name: string) => Promise<string | undefined>;
}): Promise<KeyResolution | undefined> {
	const { credential, readEnv } = options;

	const credentialScope = credential?.env?.[CREDENTIAL_SCOPE_KEY];
	const environmentScope = await readEnv(ENV.scope);
	const scope = isGigaChatScope(credentialScope)
		? credentialScope
		: isGigaChatScope(environmentScope)
			? environmentScope
			: DEFAULT_SCOPE;

	const storedKey = credential?.key ? normalizeAuthorizationKey(credential.key) : undefined;
	if (storedKey) {
		if (credential?.env?.[CREDENTIAL_RESOLVED_TOKEN_KEY] === CREDENTIAL_RESOLVED_TOKEN_VALUE) {
			return { accessToken: storedKey, scope, source: "resolved GigaChat access token" };
		}
		return { authorizationKey: storedKey, scope, source: "stored Authorization key" };
	}

	for (const name of [ENV.credentials, ENV.authorizationKey]) {
		const value = await readEnv(name);
		if (value) {
			const authorizationKey = normalizeAuthorizationKey(value);
			if (authorizationKey) return { authorizationKey, scope, source: name };
		}
	}

	const accessToken = (await readEnv(ENV.accessToken))?.trim();
	if (accessToken) {
		return { accessToken, scope, source: ENV.accessToken };
	}

	return undefined;
}

function describeTokenError(status: number, statusText: string, body: string, scope: GigaChatScope, retryAfter?: string): string {
	const detail = extractErrorMessage(body);
	let message = `GigaChat token request failed (${status} ${statusText || "error"})`;
	if (detail) message += `: ${detail}`;
	const retryHint = retryAfter?.replace(/[\r\n\t]+/g, " ").trim().slice(0, 200);
	if (retryHint) message += `. Retry after: ${retryHint}`;
	if (status === 401 || status === 403) {
		message +=
			". Check that the value is the Authorization key from the GigaChat API console (Base64 of client_id:client_secret), not the client secret itself";
		if (scope !== "GIGACHAT_API_PERS") {
			message += `. Scope ${scope} requires a GigaChat API client certificate; individual keys use GIGACHAT_API_PERS`;
		}
	}
	return message;
}

/** Best-effort extraction of a human-readable message from an error body. */
export function extractErrorMessage(body: string): string | undefined {
	const trimmed = body.trim();
	if (trimmed.length === 0) return undefined;
	try {
		const parsed: unknown = JSON.parse(trimmed);
		if (typeof parsed === "string") return parsed;
		if (parsed && typeof parsed === "object") {
			const record = parsed as Record<string, unknown>;
			for (const key of ["message", "error_description", "error", "detail"]) {
				const value = record[key];
				if (typeof value === "string" && value.length > 0) return value;
				if (value && typeof value === "object") {
					const nested = (value as Record<string, unknown>).message;
					if (typeof nested === "string" && nested.length > 0) return nested;
				}
			}
		}
	} catch {
		// Not JSON: fall through to the raw body.
	}
	return trimmed.slice(0, 2000);
}

function toExpiryMillis(expiresAt: unknown): number {
	if (typeof expiresAt === "number" && Number.isFinite(expiresAt) && expiresAt > 0) {
		// The service reports seconds; tolerate millisecond timestamps as well.
		return expiresAt > 1e12 ? expiresAt : expiresAt * 1000;
	}
	return Date.now() + FALLBACK_TTL_MS;
}

/**
 * Exchange an Authorization key for a fresh access token.
 * The token endpoint allows up to 10 requests per second, so callers should go
 * through {@link getAccessToken} instead of calling this directly.
 */
export async function requestAccessToken(options: TokenRequestOptions): Promise<AccessToken> {
	const authUrl = options.authUrl ?? DEFAULT_AUTH_URL;
	const fetchImpl = options.fetchImpl ?? globalThis.fetch;
	options.signal?.throwIfAborted();

	let response: Response;
	try {
		response = await fetchImpl(
			authUrl,
			withGigaChatTrust({
				method: "POST",
				headers: {
					"Content-Type": "application/x-www-form-urlencoded",
					Accept: "application/json",
					Authorization: `Basic ${options.authorizationKey}`,
					RqUID: crypto.randomUUID(),
					"User-Agent": USER_AGENT,
				},
				body: new URLSearchParams({ scope: options.scope }).toString(),
				signal: options.signal,
			}),
		);
	} catch (error) {
		if (isTlsTrustError(error)) {
			throw new Error(
				`GigaChat token request failed during the TLS handshake (${authUrl}). The endpoint uses the Russian Trusted CA; this provider ships it in certs/. If the file is missing, reinstall the package or point ${ENV.caBundle} at a copy of the certificate.`,
				{ cause: error },
			);
		}
		throw error;
	}

	const body = await response.text();
	if (!response.ok) {
		throw new Error(describeTokenError(response.status, response.statusText, body, options.scope, response.headers.get("retry-after") ?? undefined));
	}

	let parsed: unknown;
	try {
		parsed = JSON.parse(body);
	} catch {
		throw new Error("GigaChat token request returned a body that is not JSON.");
	}
	const record = parsed as Record<string, unknown> | null;
	const accessToken = record && typeof record.access_token === "string" ? record.access_token.trim() : undefined;
	if (!accessToken) {
		throw new Error("GigaChat token response did not contain access_token.");
	}

	return { accessToken, expiresAt: toExpiryMillis(record?.expires_at) };
}

function cacheKey(options: TokenRequestOptions): string {
	return `${options.authUrl ?? DEFAULT_AUTH_URL}\u0000${options.scope}\u0000${options.authorizationKey}`;
}

/** Return a cached access token, or exchange the Authorization key for a new one. */
export async function getAccessToken(options: TokenRequestOptions): Promise<AccessToken> {
	const key = cacheKey(options);
	const cached = tokenCache.get(key);
	if (cached && cached.expiresAt - EXPIRY_MARGIN_MS > Date.now()) {
		return { accessToken: cached.accessToken, expiresAt: cached.expiresAt };
	}

	const pending = inflightTokens.get(key);
	if (pending) return pending;

	const request = requestAccessToken(options)
		.then((token) => {
			tokenCache.set(key, { accessToken: token.accessToken, expiresAt: token.expiresAt });
			return token;
		})
		.finally(() => {
			inflightTokens.delete(key);
		});
	inflightTokens.set(key, request);
	return request;
}

function resolveScopeFromPrompt(answer: string): GigaChatScope {
	return isGigaChatScope(answer) ? answer : DEFAULT_SCOPE;
}

export interface GigaChatAuthOptions {
	/** OAuth endpoint, defaults to {@link DEFAULT_AUTH_URL}. */
	authUrl?: string;
	/** Injection point for tests. */
	fetchImpl?: typeof globalThis.fetch;
}

/**
 * Build pi's API-key auth for GigaChat. The stored key is the Authorization
 * key; access tokens are derived and cached per process.
 */
export function createGigaChatAuth(options: GigaChatAuthOptions = {}): ApiKeyAuth {
	const authUrl = options.authUrl ?? DEFAULT_AUTH_URL;
	const fetchImpl = options.fetchImpl;

	return {
		name: "GigaChat Authorization key",
		async login(interaction) {
			interaction.signal.throwIfAborted();
			const scope = resolveScopeFromPrompt(
				await interaction.prompt({
					type: "select",
					message: "Which GigaChat API scope was this Authorization key issued for?",
					options: SCOPES.map((value) => ({
						id: value,
						label: value,
						description:
							value === "GIGACHAT_API_PERS"
								? "Individual access (freemium or individual tariff). No client certificate required."
								: "Legal-entity access. Requires a GigaChat API client certificate.",
					})),
				}),
			);

			const rawKey = await interaction.prompt({
				type: "secret",
				message: "Paste the GigaChat Authorization key",
				placeholder: "Base64 of client_id:client_secret",
			});
			const authorizationKey = normalizeAuthorizationKey(rawKey);
			if (authorizationKey.length === 0) {
				throw new Error("No Authorization key was provided.");
			}

			interaction.notify({ type: "progress", message: "Requesting a GigaChat access token…" });
			const token = await getAccessToken({ authorizationKey, scope, authUrl, signal: interaction.signal, fetchImpl });
			interaction.notify({
				type: "info",
				message: `GigaChat access token received for ${scope}. It expires at ${new Date(token.expiresAt).toLocaleString()} and is renewed automatically.`,
			});

			return { type: "api_key", key: authorizationKey, env: { [CREDENTIAL_SCOPE_KEY]: scope } };
		},
		async check({ ctx, credential, signal }) {
			const resolved = await resolveKey({ credential, readEnv: (name) => ctx.env(name) });
			signal.throwIfAborted();
			if (!resolved) return undefined;
			return { type: "api_key", source: resolved.source };
		},
		async resolve({ ctx, credential, signal }): Promise<AuthResult | undefined> {
			const resolved = await resolveKey({ credential, readEnv: (name) => ctx.env(name) });
			signal.throwIfAborted();
			if (!resolved) return undefined;

			const accessToken =
				resolved.accessToken ??
				(
					await getAccessToken({
						authorizationKey: resolved.authorizationKey ?? "",
						scope: resolved.scope,
						authUrl,
						signal,
						fetchImpl,
					})
				).accessToken;
			signal.throwIfAborted();

			return {
				auth: { apiKey: accessToken },
				env: { [CREDENTIAL_SCOPE_KEY]: resolved.scope, [CREDENTIAL_RESOLVED_TOKEN_KEY]: CREDENTIAL_RESOLVED_TOKEN_VALUE },
				source: resolved.accessToken ? resolved.source : `GigaChat access token (${resolved.scope})`,
			};
		},
	};
}

