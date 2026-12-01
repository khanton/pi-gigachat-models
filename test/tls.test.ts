/**
 * Tests for the bundled Russian Trusted CA and the per-request dispatcher.
 */

import assert from "node:assert/strict";
import { X509Certificate } from "node:crypto";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { delimiter, join } from "node:path";
import { tmpdir } from "node:os";
import test from "node:test";

import {
	BUNDLED_CA_FILES,
	bundledCaPaths,
	collectCaCertificates,
	createGigaChatDispatcher,
	isTlsTrustError,
	withGigaChatTrust,
} from "../src/tls.ts";

/** SHA-256 fingerprints published for the Ministry certificates. */
const EXPECTED_FINGERPRINTS: Record<string, string> = {
	"russian-trusted-root-ca.pem": "d2:6d:2d:02:31:b7:c3:9f:92:cc:73:85:12:ba:54:10:35:19:e4:40:5d:68:b5:bd:70:3e:97:88:ca:8e:cf:31",
	"russian-trusted-sub-ca.pem": "bb:bd:e2:10:3e:79:0b:99:9e:c6:2b:d0:3c:f6:25:a5:a2:e7:c3:16:e1:0a:fe:6a:49:0e:ed:ea:d8:b3:fd:9b",
};

test("bundled certificates match the published Ministry fingerprints", () => {
	const paths = bundledCaPaths();
	assert.equal(paths.length, BUNDLED_CA_FILES.length);

	for (const [name, expected] of Object.entries(EXPECTED_FINGERPRINTS)) {
		const path = paths.find((candidate) => candidate.endsWith(name));
		assert.ok(path, `missing bundled certificate ${name}`);
		const certificate = new X509Certificate(readFileSync(path));
		assert.equal(certificate.fingerprint256.toLowerCase(), expected);
		assert.match(certificate.subject, /The Ministry of Digital Development and Communications/);
	}
});

test("collectCaCertificates keeps the default roots and appends extra files", () => {
	const ca = collectCaCertificates({ env: {}, onMissing: () => {} });
	assert.ok(ca.length > BUNDLED_CA_FILES.length);
	for (const path of bundledCaPaths()) {
		assert.ok(ca.includes(readFileSync(path, "utf8")));
	}

	const extra = collectCaCertificates({ env: { GIGACHAT_CA_BUNDLE: bundledCaPaths().join(delimiter) } });
	assert.equal(extra.length, ca.length + BUNDLED_CA_FILES.length);
	assert.deepEqual(extra.slice(-2), bundledCaPaths().map((path) => readFileSync(path, "utf8")));
});

test("collectCaCertificates reports missing and invalid PEM files", () => {
	const directory = mkdtempSync(join(tmpdir(), "gigachat-ca-"));
	const invalidPem = join(directory, "invalid.pem");
	writeFileSync(invalidPem, "not a certificate");
	try {
		const missing: string[] = [];
		collectCaCertificates({
			env: { GIGACHAT_CA_BUNDLE: `/nonexistent/ca.pem${delimiter}${invalidPem}` },
			onMissing: (path) => missing.push(path),
		});
		assert.deepEqual(missing, ["/nonexistent/ca.pem", invalidPem]);
	} finally {
		rmSync(directory, { recursive: true, force: true });
	}
});

test("withGigaChatTrust attaches a dispatcher and keeps the rest of the init", () => {
	const dispatcher = createGigaChatDispatcher(collectCaCertificates({ env: {} }));
	const init = withGigaChatTrust({
		method: "POST",
		body: "scope=GIGACHAT_API_PERS",
		credentials: "include",
		redirect: "manual",
		...{ dispatcher },
	});
	assert.equal(init.method, "POST");
	assert.equal(init.body, "scope=GIGACHAT_API_PERS");
	assert.equal(init.credentials, "include");
	assert.equal(init.redirect, "manual");
	assert.ok(init.dispatcher);
});

test("isTlsTrustError recognises certificate failures and ignores other errors", () => {
	assert.equal(isTlsTrustError(new Error("fetch failed", { cause: new Error("self-signed certificate in certificate chain") })), true);
	assert.equal(isTlsTrustError(new Error("unable to get local issuer certificate")), true);
	assert.equal(
		isTlsTrustError(new Error("outer", { cause: new Error("middle", { cause: new Error("inner", { cause: new Error("self-signed certificate") }) }) })),
		true,
	);
	assert.equal(isTlsTrustError(new Error("fetch failed", { cause: new Error("ECONNREFUSED") })), false);
	assert.equal(isTlsTrustError("plain string"), false);
});