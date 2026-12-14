/**
 * Image generation for the GigaChat provider.
 *
 * GigaChat has no dedicated image endpoint: a generation is one v2 chat turn
 * with the built-in `image_generate` tool enabled, and the produced pictures
 * arrive as `target: "image"` file references that have to be downloaded from
 * `GET /files/{id}/content`. This module implements pi's image contract
 * (`generateImages`) on top of that: upload inputs, ask for a generation, then
 * turn the returned ids into base64 image blocks.
 */

import type {
	AssistantImages,
	ImageApi,
	ImageContent,
	ImageModel,
	ImagesContext,
	ImagesOptions,
	Usage,
} from "@earendil-works/pi-ai";

import { ENV, PROVIDER_ID } from "./constants.ts";
import { downloadFile, uploadImages } from "./files.ts";
import { gigaChatHeaders } from "./headers.ts";
import { isTlsTrustError, withGigaChatTrust } from "./tls.ts";

/** pi's image API id for this provider; registered under `images` in `createProvider`. */
export const IMAGE_API_ID = "gigachat-images";

/**
 * Id pi sees in its image catalog. It is a provider-side name, not a model the
 * service knows: GigaChat has no dedicated image model, and a request that names
 * one fails with `404 No such model`. Exported so `/gigachat-image` can look the
 * model up in the session registry.
 */
export const IMAGE_MODEL_ID = "GigaChat-Image";

/**
 * Chat model that actually runs the `image_generate` tool. Generation happens in
 * an ordinary v2 chat turn (v1 rejects the tool outright), and every GigaChat 2/3
 * model serves it — `GigaChat-2-Max` is the balanced default. Override with
 * {@link ENV.imageModel} when a tariff enables the tool on another model only.
 */
const DEFAULT_IMAGE_WIRE_MODEL = "GigaChat-2-Max";

/** GigaChat documents a 15 MB ceiling for a single image. */
const IMAGE_MAX_BYTES = 15 * 1024 * 1024;

/** GigaChat accepts at most ten images per request. */
const IMAGE_MAX_PER_REQUEST = 10;

const ZERO_COST = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 };

/** Build the image model pi lists next to the chat models. */
export function gigachatImageModel(baseUrl: string): ImageModel<ImageApi> {
	return {
		id: IMAGE_MODEL_ID,
		name: "GigaChat Image",
		api: IMAGE_API_ID,
		provider: PROVIDER_ID,
		baseUrl,
		type: "image",
		output: ["image"],
		input: ["text", "image"],
		cost: { ...ZERO_COST },
		inputLimits: {
			images: {
				maxPerMessage: 1,
				maxPerRequest: IMAGE_MAX_PER_REQUEST,
				resize: { maxBytes: IMAGE_MAX_BYTES },
			},
		},
	};
}

/** `/v1` and `/v2` differ only by the version segment. */
function v2BaseUrl(baseUrl: string): string {
	const trimmed = baseUrl.replace(/\/+$/, "");
	return /\/v\d+$/.test(trimmed) ? trimmed.replace(/\/v\d+$/, "/v2") : `${trimmed}/v2`;
}

/** Wire model id for the generation turn, see {@link DEFAULT_IMAGE_WIRE_MODEL}. */
export function imageWireModelId(): string {
	const value = process.env[ENV.imageModel]?.trim();
	return value && value.length > 0 ? value : DEFAULT_IMAGE_WIRE_MODEL;
}

/** `X-Client-ID` from the environment; empty values are treated as unset. */
function configuredClientId(): string | undefined {
	const value = process.env[ENV.clientId];
	return value && value.length > 0 ? value : undefined;
}

function recordHeaders(headers: Headers): Record<string, string> {
	const record: Record<string, string> = {};
	headers.forEach((value, name) => {
		record[name] = value;
	});
	return record;
}

/** A `target: "image"` reference found anywhere in the response body. */
interface ImageFileRef {
	id: string;
	/** MIME type the service declares for the file, e.g. `image/jpeg`. */
	mime?: string;
}

/**
 * Collect image file ids from a chat response.
 *
 * The service puts them in `choices[].message.content[].files[]`, but the exact
 * nesting differs between models, so the walk is structural: any object that
 * carries a string `id` and `target: "image"` counts, wherever it sits.
 */
function collectImageFiles(value: unknown, seen = new Set<string>()): ImageFileRef[] {
	const files: ImageFileRef[] = [];
	const visit = (node: unknown): void => {
		if (Array.isArray(node)) {
			for (const entry of node) visit(entry);
			return;
		}
		if (!node || typeof node !== "object") return;
		const record = node as Record<string, unknown>;
		if (record.target === "image" && typeof record.id === "string" && record.id.length > 0) {
			if (!seen.has(record.id)) {
				seen.add(record.id);
				const mime = typeof record.mime === "string" ? record.mime : undefined;
				files.push({ id: record.id, ...(mime ? { mime } : {}) });
			}
		}
		for (const entry of Object.values(record)) visit(entry);
	};
	visit(value);
	return files;
}

/** Finish reasons that mean the request was refused instead of fulfilled. */
function refusalReason(finishReason: unknown): string | undefined {
	if (typeof finishReason !== "string") return undefined;
	return /blacklist|filter|refus|block/i.test(finishReason) ? finishReason : undefined;
}

/**
 * Map the service usage notation, which mixes v1 and v2 names.
 *
 * v1 reports `prompt_tokens` that already include cache reads. v2 reports only
 * the uncached part in `input_tokens` and puts the cache reads beside it in
 * `input_tokens_details.cached_tokens` (its `total_tokens` therefore excludes
 * them). Pi treats `input` as the whole prompt and `cacheRead` as the part of it
 * served from cache, so the two v2 numbers are added and the total is recomputed;
 * otherwise the footer would show cache reads exceeding the input.
 */
function mapUsage(raw: unknown): Usage {
	const record = (raw ?? {}) as Record<string, unknown>;
	const number = (value: unknown): number => (typeof value === "number" && Number.isFinite(value) ? value : 0);
	const details = record.input_tokens_details as Record<string, unknown> | undefined;
	const cacheRead = number(record.precached_prompt_tokens ?? details?.cached_tokens);
	const promptTokens = number(record.prompt_tokens);
	const input = promptTokens > 0 ? promptTokens : number(record.input_tokens) + cacheRead;
	const output = number(record.completion_tokens ?? record.output_tokens);
	const totalTokens = input + output;
	return {
		input,
		output,
		cacheRead,
		cacheWrite: 0,
		totalTokens,
		cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
	};
}

/** Text content of the prompt, in order; image blocks are handled separately. */
function promptText(context: ImagesContext): string {
	const parts: string[] = [];
	for (const block of context.input) {
		if (block.type === "text") parts.push(block.text);
	}
	return parts.join("\n\n");
}

/** Image blocks of the prompt, in order. */
function promptImages(context: ImagesContext): ImageContent[] {
	return context.input.filter((block): block is ImageContent => block.type === "image");
}

function errorResult(
	model: ImageModel<ImageApi>,
	message: string,
	options: { usage?: Usage; responseId?: string } = {},
): AssistantImages {
	return {
		api: model.api,
		provider: model.provider,
		model: model.id,
		output: [],
		...(options.responseId ? { responseId: options.responseId } : {}),
		...(options.usage ? { usage: options.usage } : {}),
		stopReason: "error",
		errorMessage: message,
		timestamp: Date.now(),
	};
}

/** Request body for a generation turn. */
function buildBody(text: string, fileIds: readonly string[]): Record<string, unknown> {
	const content: Record<string, unknown>[] = [];
	if (text.length > 0) content.push({ type: "text", text });
	if (fileIds.length > 0) content.push({ type: "files", files: fileIds.map((id) => ({ id })) });

	return {
		model: imageWireModelId(),
		messages: [{ role: "user", content }],
		tools: [{ image_generate: {} }],
		tool_config: { mode: "auto" },
		model_options: {},
		stream: false,
	};
}

/** Ask GigaChat for images and return them as base64 blocks. */
export async function generateImages(
	model: ImageModel<ImageApi>,
	context: ImagesContext,
	options?: ImagesOptions,
): Promise<AssistantImages> {
	const apiKey = options?.apiKey;
	if (!apiKey) return errorResult(model, "GigaChat image generation requires an access token; run /login gigachat.");

	const fetchImpl = options?.fetch ?? globalThis.fetch;
	const clientId = configuredClientId();
	const text = promptText(context);
	const images = promptImages(context);
	const outputBaseUrl = model.baseUrl;
	const url = `${v2BaseUrl(outputBaseUrl)}/chat/completions`;

	const result = (overrides: Partial<AssistantImages> = {}): AssistantImages => ({
		api: model.api,
		provider: model.provider,
		model: model.id,
		output: [],
		stopReason: "stop",
		timestamp: Date.now(),
		...overrides,
	});

	try {
		const fileIds = images.length > 0
			? await uploadImages(images, {
				baseUrl: outputBaseUrl,
				apiKey,
				fetchImpl,
				...(clientId ? { clientId } : {}),
				...(options?.signal ? { signal: options.signal } : {}),
			})
			: [];

		let payload: Record<string, unknown> = buildBody(text, fileIds);
		if (options?.onPayload) {
			const replaced = await options.onPayload(payload, model);
			if (replaced !== undefined) payload = replaced as Record<string, unknown>;
		}

		const headers = gigaChatHeaders({
			apiKey,
			extra: {
				"Content-Type": "application/json",
				Accept: "application/json",
			},
			...(clientId ? { clientId } : {}),
			...(options?.headers ? { overrides: options.headers } : {}),
		});

		let response: Response;
		try {
			response = await fetchImpl(
				url,
				withGigaChatTrust({
					method: "POST",
					headers,
					body: JSON.stringify(payload),
					...(options?.signal ? { signal: options.signal } : {}),
				}),
			);
		} catch (error) {
			if (isTlsTrustError(error)) {
				return errorResult(
					model,
					`GigaChat image generation failed during the TLS handshake (${url}). The endpoint uses the Russian Trusted CA; this provider ships it in certs/. If the file is missing, reinstall the package or point ${ENV.caBundle} at a copy of the certificate.`,
				);
			}
			throw error;
		}

		await options?.onResponse?.({ status: response.status, headers: recordHeaders(response.headers) }, model);

		const bodyText = await response.text();

		if (!response.ok) {
			if (response.status === 404 && /no such model/i.test(bodyText)) {
				return errorResult(
					model,
					`GigaChat does not know the model that runs image generation (${imageWireModelId()}). Set ${ENV.imageModel} to a chat model of this tariff, for example GigaChat-2-Max.`,
				);
			}
			if (response.status === 403) {
				return errorResult(
					model,
					`GigaChat refused image generation (403). The image_generate tool is not available for this model or tariff — enable image generation in the GigaChat console or pick a tariff that includes it.`,
				);
			}
			const detail = bodyText.slice(0, 300).trim();
			return errorResult(
				model,
				`GigaChat image generation failed (${response.status} ${response.statusText || ""})${detail ? `: ${detail}` : ""}`.trim(),
			);
		}

		let parsed: unknown;
		try {
			parsed = JSON.parse(bodyText);
		} catch {
			return errorResult(model, "GigaChat returned invalid JSON for the image generation response.");
		}

		const record = (parsed ?? {}) as Record<string, unknown>;
		// v2 answers in a `messages[]` array with a top-level `finish_reason`;
		// v1-shaped `choices[].finish_reason` is still accepted.
		const choices = Array.isArray(record.choices) ? record.choices : [];
		const firstChoice = (choices[0] ?? {}) as Record<string, unknown>;
		const finishReason = record.finish_reason ?? record.finishReason ?? firstChoice.finish_reason ?? firstChoice.finishReason;
		const usage = mapUsage(record.usage);

		const refused = refusalReason(finishReason);
		if (refused) {
			return errorResult(model, `GigaChat refused the image prompt (finish reason: ${refused}).`, { usage });
		}

		const files = collectImageFiles(parsed);
		if (files.length === 0) {
			return errorResult(model, "GigaChat finished the image request without returning any images. Try a more explicit prompt.", { usage });
		}

		const output: ImageContent[] = [];
		for (const file of files) {
			try {
				const downloaded = await downloadFile({
					baseUrl: outputBaseUrl,
					apiKey,
					fileId: file.id,
					fetchImpl,
					...(clientId ? { clientId } : {}),
					...(options?.signal ? { signal: options.signal } : {}),
				});
				const declared = file.mime?.startsWith("image/") ? file.mime : undefined;
				output.push({ type: "image", data: downloaded.data, mimeType: declared ?? downloaded.mimeType });
			} catch (error) {
				const reason = error instanceof Error ? error.message : String(error);
				return errorResult(model, `GigaChat generated image ${file.id} but it could not be downloaded: ${reason}`, { usage });
			}
		}

		const responseId = typeof record.id === "string" ? record.id : undefined;
		return result({
			output,
			usage,
			...(responseId ? { responseId } : {}),
		});
	} catch (error) {
		if (options?.signal?.aborted) {
			return { ...result(), stopReason: "aborted" };
		}
		const message = error instanceof Error ? error.message : String(error);
		return errorResult(model, `GigaChat image generation failed: ${message}`);
	}
}

/** pi's image dispatch table, keyed by `model.api`. */
export const gigaChatImages = { [IMAGE_API_ID]: { generateImages } };