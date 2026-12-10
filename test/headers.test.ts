/**
 * Tests for GigaChat header assembly and caller overrides.
 */

import assert from "node:assert/strict";
import test from "node:test";

import { USER_AGENT } from "../src/constants.ts";
import { gigaChatHeaders, requestId } from "../src/headers.ts";

const UUID_V4 = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

test("gigaChatHeaders sends the tracing headers", () => {
	const headers = gigaChatHeaders({
		apiKey: "token",
		requestId: "4c2f0f6b-32f0-4f4d-9f2f-6d0f9e0f3f11",
		sessionId: "session-1",
		clientId: "client-1",
	});

	assert.deepEqual(headers, {
		"User-Agent": USER_AGENT,
		Authorization: "Bearer token",
		"X-Request-ID": "4c2f0f6b-32f0-4f4d-9f2f-6d0f9e0f3f11",
		"X-Session-ID": "session-1",
		"X-Client-ID": "client-1",
	});
});

test("gigaChatHeaders omits optional identifiers when absent", () => {
	const headers = gigaChatHeaders({ apiKey: "token", requestId: "rid" });

	assert.equal(headers["X-Session-ID"], undefined);
	assert.equal(headers["X-Client-ID"], undefined);
	assert.equal(headers["X-Request-ID"], "rid");
});

test("gigaChatHeaders generates a UUIDv4 per request", () => {
	const first = gigaChatHeaders({ apiKey: "token" })["X-Request-ID"];
	const second = gigaChatHeaders({ apiKey: "token" })["X-Request-ID"];

	assert.match(String(first), UUID_V4);
	assert.match(String(second), UUID_V4);
	assert.notEqual(first, second);
});

test("requestId returns a UUIDv4", () => {
	assert.match(requestId(), UUID_V4);
	assert.notEqual(requestId(), requestId());
});

test("gigaChatHeaders lets overrides replace the new headers case-insensitively", () => {
	const headers = gigaChatHeaders({
		apiKey: "token",
		requestId: "rid",
		sessionId: "provider-session",
		clientId: "provider-client",
		overrides: { "x-session-id": "caller-session", "x-request-id": "caller-request" },
	});

	const sessionNames = Object.keys(headers).filter((name) => name.toLowerCase() === "x-session-id");
	assert.deepEqual(sessionNames, ["x-session-id"]);
	assert.equal(headers["x-session-id"], "caller-session");
	assert.equal(headers["x-request-id"], "caller-request");
	assert.equal(headers["X-Client-ID"], "provider-client");
});

test("gigaChatHeaders lets overrides remove any default header", () => {
	const headers = gigaChatHeaders({
		apiKey: "token",
		requestId: "rid",
		sessionId: "session-1",
		clientId: "client-1",
		overrides: { Authorization: null, "X-Client-ID": null },
	});

	assert.equal(headers.Authorization, undefined);
	assert.equal(headers["X-Client-ID"], undefined);
	assert.equal(headers["X-Session-ID"], "session-1");
});

test("gigaChatHeaders adds caller headers it did not define", () => {
	const headers = gigaChatHeaders({ apiKey: "token", requestId: "rid", overrides: { "X-Custom": "1" } });

	assert.equal(headers["X-Custom"], "1");
	assert.equal(headers.Authorization, "Bearer token");
});