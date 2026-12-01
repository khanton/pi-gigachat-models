/**
 * TLS trust for GigaChat endpoints.
 *
 * `ngw.devices.sberbank.ru:9443` (OAuth) and `api.giga.chat` present
 * certificates issued by the Russian Trusted Root CA through the Russian
 * Trusted Sub CA, both published by the Ministry of Digital Development. Node's
 * default trust store does not contain them, so a plain `fetch` fails with
 * `fetch failed: self-signed certificate in certificate chain`.
 *
 * The two certificates are bundled in `certs/` (verbatim copies of the files
 * published at https://www.gosuslugi.ru/landing/crt_linux and
 * https://gu-st.ru/content/lending/) and are added to the connection through an
 * undici dispatcher. Only requests issued by this provider use that dispatcher,
 * so the process-wide trust store is untouched and TLS verification stays on.
 */

import { readFileSync } from "node:fs";
import { rootCertificates } from "node:tls";
import { fileURLToPath } from "node:url";

import { Agent, type Dispatcher } from "undici";

import { ENV } from "./constants.ts";

/** Bundled certificates, in the order they are added to the trust list. */
export const BUNDLED_CA_FILES = ["russian-trusted-root-ca.pem", "russian-trusted-sub-ca.pem"] as const;

/** Absolute path of the directory that holds the bundled certificates. */
export function bundledCaDirectory(): string {
	return fileURLToPath(new URL("../certs/", import.meta.url));
}

/** Absolute paths of the bundled certificates. */
export function bundledCaPaths(): string[] {
	return BUNDLED_CA_FILES.map((name) => `${bundledCaDirectory()}${name}`);
}

function readCaFile(path: string): string | undefined {
	try {
		const pem = readFileSync(path, "utf8");
		return pem.includes("BEGIN CERTIFICATE") ? pem : undefined;
	} catch {
		return undefined;
	}
}

/**
 * Collect the CA bundle used for GigaChat connections: Node's default roots,
 * the bundled Russian Trusted certificates, `NODE_EXTRA_CA_CERTS` and the files
 * named in `GIGACHAT_CA_BUNDLE`. Missing optional files are skipped; missing
 * bundled files are reported through `onMissing` so the caller can warn once.
 */
export function collectCaCertificates(options: {
	onMissing?: (path: string) => void;
	env?: Record<string, string | undefined>;
} = {}): string[] {
	const env = options.env ?? process.env;
	const ca: string[] = [...rootCertificates];

	for (const path of bundledCaPaths()) {
		const pem = readCaFile(path);
		if (pem) ca.push(pem);
		else options.onMissing?.(path);
	}

	const extra = [env.NODE_EXTRA_CA_CERTS, env[ENV.caBundle]]
		.filter((value): value is string => typeof value === "string" && value.length > 0)
		.flatMap((value) => value.split(process.platform === "win32" ? ";" : ":"))
		.filter((value) => value.length > 0);

	for (const path of extra) {
		const pem = readCaFile(path);
		if (pem) ca.push(pem);
		else options.onMissing?.(path);
	}

	return ca;
}

/** Build a dispatcher that trusts GigaChat certificates plus everything in `ca`. */
export function createGigaChatDispatcher(ca: string[]): Dispatcher {
	return new Agent({ connect: { ca } });
}

let cachedDispatcher: Dispatcher | undefined;
let cacheKey: string | undefined;
let warnedAboutMissingCa = false;

/**
 * Memoized dispatcher for GigaChat requests. Returns `undefined` when no
 * dispatcher can be built, so callers fall back to plain `fetch`.
 */
export function gigaChatDispatcher(): Dispatcher | undefined {
	const key = `${bundledCaDirectory()}\u0000${process.env.NODE_EXTRA_CA_CERTS ?? ""}\u0000${process.env[ENV.caBundle] ?? ""}`;
	if (cacheKey === key) return cachedDispatcher;

	cacheKey = key;
	try {
		const ca = collectCaCertificates({
			onMissing: (path) => {
				if (warnedAboutMissingCa) return;
				warnedAboutMissingCa = true;
				process.emitWarning(
					`GigaChat: TLS certificate file is missing or unreadable: ${path}. Requests that need the Russian Trusted CA will fail.`,
				);
			},
		});
		cachedDispatcher = createGigaChatDispatcher(ca);
		return cachedDispatcher;
	} catch (error) {
		cachedDispatcher = undefined;
		cacheKey = undefined;
		process.emitWarning(`GigaChat: could not prepare the TLS trust for GigaChat endpoints: ${String(error)}`);
		return undefined;
	}
}

/**
 * Attach the GigaChat dispatcher to a request. The returned object is a valid
 * `RequestInit`; `dispatcher` is an undici-only extension that `fetch`
 * implementations built on undici (Node's global `fetch`) understand.
 */
export function withGigaChatTrust(init: RequestInit): RequestInit & { dispatcher?: Dispatcher } {
	const dispatcher = gigaChatDispatcher();
	return dispatcher ? { ...init, dispatcher } : { ...init };
}

/** Report whether an error came from the TLS handshake, so callers can add a hint. */
export function isTlsTrustError(error: unknown): boolean {
	const messages: string[] = [];
	let current: unknown = error;
	for (let depth = 0; depth < 4 && current && typeof current === "object"; depth += 1) {
		const cause = (current as { cause?: unknown }).cause;
		const message = (current as { message?: unknown }).message;
		if (typeof message === "string") messages.push(message);
		current = cause;
	}
	if (typeof current === "string") messages.push(current);
	const text = messages.join(" | ").toLowerCase();
	return (
		text.includes("self-signed certificate") ||
		text.includes("unable to get local issuer") ||
		text.includes("unable to verify the first certificate") ||
		text.includes("certificate is not trusted") ||
		text.includes("unable to get issuer certificate")
	);
}