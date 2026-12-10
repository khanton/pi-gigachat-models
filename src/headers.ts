/**
 * Header assembly for GigaChat REST requests.
 *
 * GigaChat's OpenAPI declares `X-Request-ID`, `X-Session-ID` and `X-Client-ID` on
 * every operation. They exist for logging and, in the case of the client id, for
 * scoping access to uploaded files, so they belong in one place instead of being
 * re-derived by each call site.
 *
 * The OAuth token endpoint (`ngw.devices.sberbank.ru`) is deliberately excluded:
 * it authenticates with the Authorization key and does not use these headers.
 */

import { USER_AGENT } from "./constants.ts";

/** Options shared by every request the provider makes to a GigaChat REST endpoint. */
export interface GigaChatHeaderOptions {
	/** Access token; sent as `Authorization: Bearer …`. */
	apiKey: string;
	/** Value for `X-Request-ID`; a fresh UUIDv4 is generated when omitted. */
	requestId?: string;
	/** Value for `X-Session-ID`; the header is omitted when absent. */
	sessionId?: string;
	/** Value for `X-Client-ID`; the header is omitted when absent. */
	clientId?: string;
	/**
	 * Endpoint-specific transport headers (`Content-Type`, `Accept`, …). They join
	 * the base map and stay overridable, because a caller may legitimately want to
	 * drop `Cache-Control` or send a different `Accept`.
	 */
	extra?: Record<string, string>;
	/**
	 * Caller headers applied last. Names match case-insensitively; a `null` value
	 * removes the header instead of sending it.
	 */
	overrides?: Record<string, string | null>;
}

/** A new request identifier in the UUIDv4 format GigaChat expects. */
export function requestId(): string {
	return crypto.randomUUID();
}

/**
 * Build the headers every GigaChat REST request starts from.
 *
 * Endpoint-specific transport headers come in through `extra` so that they are
 * part of the same map the caller's overrides act on.
 */
export function gigaChatHeaders(options: GigaChatHeaderOptions): Record<string, string> {
	const headers: Record<string, string> = {
		...(options.extra ?? {}),
		"User-Agent": USER_AGENT,
		Authorization: `Bearer ${options.apiKey}`,
		"X-Request-ID": options.requestId ?? requestId(),
	};
	if (options.sessionId) headers["X-Session-ID"] = options.sessionId;
	if (options.clientId) headers["X-Client-ID"] = options.clientId;

	for (const [name, value] of Object.entries(options.overrides ?? {})) {
		const existingName = Object.keys(headers).find((key) => key.toLowerCase() === name.toLowerCase());
		if (existingName) delete headers[existingName];
		if (value !== null) headers[name] = value;
	}

	return headers;
}