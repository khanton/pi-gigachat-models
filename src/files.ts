/**
 * Image upload for the GigaChat provider.
 *
 * GigaChat does not accept inline images: a picture has to be uploaded to
 * `POST {baseUrl}/files` first, and the returned file id is then referenced from
 * the `attachments` array of the `messages` entry that carries the picture. A
 * request-level `attachments` field is ignored without an error, which silently
 * hides the image from the model. Uploaded files stay valid for a while, so ids
 * are cached per image content to avoid uploading the same screenshot on every
 * turn.
 */

import { createHash } from "node:crypto";

import { ENV } from "./constants.ts";
import { gigaChatHeaders } from "./headers.ts";
import { isTlsTrustError, withGigaChatTrust } from "./tls.ts";

interface CacheEntry {
	id: string;
	/** Wall-clock time of the upload, used for expiry. */
	createdAt: number;
}

/**
 * Uploaded files are deleted by GigaChat after a period the docs do not pin
 * down. Cache well below a day, then upload again.
 */
const CACHE_TTL_MS = 6 * 60 * 60 * 1000;

const cache = new Map<string, CacheEntry>();

/** Drop every cached file id. Used by tests and after a 401/403 response. */
export function clearFileCache(): void {
	cache.clear();
}

/** Download a file by id and return base64 data plus MIME type.
 *  - Rejects above a byte ceiling with an actionable message.
 *  - Uses the service Content-Type when the filename has no known extension.
 */
export async function downloadFile({
	baseUrl,
	apiKey,
	fileId,
	fetchImpl,
	signal,
	clientId,
}: {
	baseUrl: string;
	apiKey: string;
	fileId: string;
	fetchImpl?: typeof globalThis.fetch;
	signal?: AbortSignal;
	clientId?: string;
}): Promise<{ data: string; mimeType: string }> {
	const url = `${baseUrl.replace(/\/+$/, "")}/files/${encodeURIComponent(fileId)}/content`;
	const fetchImplResolved = fetchImpl ?? globalThis.fetch;
	const headers = gigaChatHeaders({
		apiKey,
		clientId,
	});

	let response: Response;
	try {
		response = await fetchImplResolved(
			url,
			withGigaChatTrust({
				method: "GET",
				headers,
				...(signal ? { signal } : {}),
			}),
		);
	} catch (error) {
		if (isTlsTrustError(error)) {
			throw new Error(
				`GigaChat file download failed during the TLS handshake (${url}). The endpoint uses the Russian Trusted CA; this provider ships it in certs/. If the file is missing, reinstall the package or point ${ENV.caBundle} at a copy of the certificate.`,
				{ cause: error },
			);
		}
		throw error;
	}

	const contentLength = Number(response.headers.get("content-length") ?? "0");
	const BYTE_CEILING = 15 * 1024 * 1024;
	if (contentLength > BYTE_CEILING) {
		throw new Error(`GigaChat file ${fileId} is ${contentLength} bytes, which exceeds the 15 MB ceiling.`);
	}

	const arrayBuffer = await response.arrayBuffer();
	if (arrayBuffer.byteLength > BYTE_CEILING) {
		throw new Error(`GigaChat file ${fileId} is ${arrayBuffer.byteLength} bytes, which exceeds the 15 MB ceiling.`);
	}

	const base64 = Buffer.from(arrayBuffer).toString("base64");

	const disposition = response.headers.get("content-disposition") ?? "";
	let filename = "";
	const filenameMatch = /filename\*=UTF-8''([^;]+)|filename="?([^";]+)"?/i.exec(disposition ?? "");
	if (filenameMatch) {
		filename =
			filenameMatch[1] ?? filenameMatch[2] ?? "";
	}

	let mimeType = "";
	if (filename) {
		const extMatch = filename.match(/\.([a-z0-9]+)$/i);
		if (extMatch) {
			const ext = (extMatch[1] ?? "").toLowerCase();
			const map: Record<string, string> = {
				png: "image/png",
				jpg: "image/jpeg",
				jpeg: "image/jpeg",
				webp: "image/webp",
				gif: "image/gif",
				bmp: "image/bmp",
				tiff: "image/tiff",
				tif: "image/tiff",
			};
			mimeType = map[ext] ?? "";
		}
	}
	if (!mimeType) {
		mimeType = response.headers.get("content-type") ?? "application/octet-stream";
	}
	if (!mimeType) mimeType = "application/octet-stream";

	return { data: base64, mimeType };
}

function cacheKey(data: string, mimeType: string): string {
	return createHash("sha256").update(mimeType).update("\0").update(data).digest("hex");
}

/** Guess an extension GigaChat accepts from a MIME type. */
function extensionFor(mimeType: string): string {
	switch (mimeType) {
		case "image/png":
			return "png";
		case "image/webp":
			return "webp";
		case "image/gif":
			return "gif";
		case "image/bmp":
			return "bmp";
		case "image/tiff":
			return "tiff";
		default:
			return "jpg";
	}
}

export interface UploadImageOptions {
	/** REST root, e.g. `https://api.giga.chat/v1`. */
	baseUrl: string;
	/** GigaChat access token. */
	apiKey: string;
	/** Base64 payload of the image block. */
	data: string;
	/** MIME type reported by the image block. */
	mimeType: string;
	/** Extra headers copied from the chat request (authorization is set here). */
	headers?: Record<string, string>;
	/** Pi session id forwarded as `X-Session-ID`. */
	sessionId?: string;
	/** `X-Client-ID`; GigaChat scopes stored files to this value. */
	clientId?: string;
	/** Injection point for tests. */
	fetchImpl?: typeof globalThis.fetch;
	signal?: AbortSignal;
}

/** Upload one image and return its GigaChat file id. */
export async function uploadImage(options: UploadImageOptions): Promise<string> {
	const key = cacheKey(options.data, options.mimeType);
	const cached = cache.get(key);
	if (cached && Date.now() - cached.createdAt < CACHE_TTL_MS) return cached.id;

	const bytes = Buffer.from(options.data, "base64");
	const form = new FormData();
	form.append("purpose", "general");
	form.append(
		"file",
		new Blob([new Uint8Array(bytes)], { type: options.mimeType }),
		`image.${extensionFor(options.mimeType)}`,
	);

	const url = `${options.baseUrl.replace(/\/+$/, "")}/files`;
	const fetchImpl = options.fetchImpl ?? globalThis.fetch;
	const overrides: Record<string, string | null> = {};
	for (const [name, value] of Object.entries(options.headers ?? {})) {
		if (name.toLowerCase() === "content-type") continue; // FormData sets its own boundary.
		overrides[name] = value;
	}
	const headers = gigaChatHeaders({
		apiKey: options.apiKey,
		extra: { Accept: "application/json" },
		...(options.sessionId ? { sessionId: options.sessionId } : {}),
		...(options.clientId ? { clientId: options.clientId } : {}),
		...(Object.keys(overrides).length > 0 ? { overrides } : {}),
	});

	// The upload endpoint sits behind the same Russian Trusted CA as the rest of
	// the API: without the bundled certificates the request dies in the handshake
	// with a bare `TypeError: fetch failed`.
	let response: Response;
	try {
		response = await fetchImpl(
			url,
			withGigaChatTrust({
				method: "POST",
				headers,
				body: form,
				...(options.signal ? { signal: options.signal } : {}),
			}),
		);
	} catch (error) {
		if (isTlsTrustError(error)) {
			throw new Error(
				`GigaChat image upload failed during the TLS handshake (${url}). The endpoint uses the Russian Trusted CA; this provider ships it in certs/. If the file is missing, reinstall the package or point ${ENV.caBundle} at a copy of the certificate.`,
				{ cause: error },
			);
		}
		throw error;
	}

	const text = await response.text();
	if (!response.ok) {
		throw new Error(`GigaChat rejected the image upload (${response.status} ${response.statusText || ""})${text ? `: ${text.slice(0, 300)}` : ""}`.trim());
	}

	let id: string | undefined;
	try {
		const parsed: unknown = JSON.parse(text);
		if (parsed && typeof parsed === "object" && typeof (parsed as { id?: unknown }).id === "string") {
			id = (parsed as { id: string }).id;
		}
	} catch {
		// Fall through to the error below.
	}
	if (!id) throw new Error("GigaChat returned an image upload response without a file id.");

	cache.set(key, { id, createdAt: Date.now() });
	return id;
}

/** Upload a list of images sequentially, preserving order. */
export async function uploadImages(
	inputs: readonly { data: string; mimeType: string }[],
	options: Omit<UploadImageOptions, "data" | "mimeType">,
): Promise<string[]> {
	const ids: string[] = [];
	for (const input of inputs) {
		ids.push(await uploadImage({ ...options, data: input.data, mimeType: input.mimeType }));
	}
	return ids;
}