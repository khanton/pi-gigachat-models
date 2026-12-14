/**
 * GigaChat model catalog.
 *
 * The static list mirrors the models documented at
 * https://developers.sber.ru/docs/ru/gigachat/models/main and is refreshed from
 * `GET /models` at startup, so models that appear later (or legacy previews)
 * are picked up without a code change.
 *
 * GigaChat bills in rubles per million tokens, which pi cannot reconcile with
 * its USD cost estimate, so every model reports zero cost.
 */

import type { Model } from "@earendil-works/pi-ai";

import { getAccessToken, normalizeAuthorizationKey, readProcessEnv, resolveKey } from "./auth.ts";
import { API_ID, DEFAULT_AUTH_URL, DEFAULT_BASE_URL, ENV, PROVIDER_ID } from "./constants.ts";
import { gigaChatHeaders } from "./headers.ts";
import { withGigaChatTrust } from "./tls.ts";

export type GigaChatChatModel = Model<typeof API_ID>;

const ZERO_COST = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 };

/** Context window documented for every current GigaChat 2/3 model. */
const CONTEXT_WINDOW = 128_000;

/** GigaChat documents a 15 MB ceiling for a single image. */
const IMAGE_MAX_BYTES = 15 * 1024 * 1024;

/**
 * Image limits pi uses to resize or refuse pictures before the upload runs.
 *
 * GigaChat reads one picture from the `attachments` array of the message that
 * carries it and keeps at most ten pictures per request, which matches what
 * `stream.ts` sends.
 */
const IMAGE_LIMITS = {
	maxPerMessage: 1,
	maxPerRequest: 10,
	resize: { maxBytes: IMAGE_MAX_BYTES },
} as const;
/** Reasonable output ceiling; GigaChat truncates with `finish_reason: length` beyond it. */
const MAX_OUTPUT_TOKENS = 8_192;

export interface ModelSpec {
	id: string;
	name: string;
	contextWindow: number;
	maxTokens: number;
	input?: ("text" | "image")[];
}

/** Documented models, in the order they are shown in `/model`. */
export const KNOWN_MODELS: readonly ModelSpec[] = [
	{ id: "GigaChat-3-Ultra", name: "GigaChat 3 Ultra", contextWindow: CONTEXT_WINDOW, maxTokens: MAX_OUTPUT_TOKENS, input: ["text", "image"] },
	{ id: "GigaChat-2-Max", name: "GigaChat 2 Max", contextWindow: CONTEXT_WINDOW, maxTokens: MAX_OUTPUT_TOKENS, input: ["text", "image"] },
	{ id: "GigaChat-2-Pro", name: "GigaChat 2 Pro", contextWindow: CONTEXT_WINDOW, maxTokens: MAX_OUTPUT_TOKENS, input: ["text", "image"] },
	{ id: "GigaChat-2-Lite", name: "GigaChat 2 Lite", contextWindow: CONTEXT_WINDOW, maxTokens: MAX_OUTPUT_TOKENS, input: ["text", "image"] },
	// Advertised by `GET /models` but not described on the public models page yet.
	{ id: "GigaChat-2", name: "GigaChat 2", contextWindow: CONTEXT_WINDOW, maxTokens: MAX_OUTPUT_TOKENS, input: ["text", "image"] },
	{ id: "GigaChat-3-Pro", name: "GigaChat 3 Pro", contextWindow: CONTEXT_WINDOW, maxTokens: MAX_OUTPUT_TOKENS, input: ["text", "image"] },
	{ id: "GigaChat-3-Lightning", name: "GigaChat 3 Lightning", contextWindow: CONTEXT_WINDOW, maxTokens: MAX_OUTPUT_TOKENS, input: ["text", "image"] },
];

/**
 * Build a pi model entry.
 *
 * Current GigaChat 2/3 models accept images, so image input is advertised by
 * default; GigaChat exposes no reasoning blocks, so `reasoning` stays false.
 */
export function buildModel(spec: ModelSpec, baseUrl: string): GigaChatChatModel {
	const declared = spec.input ?? ["text", "image"];
	const input: ("text" | "image")[] = ["text"];
	for (const modality of declared) {
		if (modality === "image" && !input.includes("image")) input.push("image");
	}
	return {
		id: spec.id,
		name: spec.name,
		api: API_ID,
		provider: PROVIDER_ID,
		baseUrl,
		reasoning: false,
		input,
		cost: { ...ZERO_COST },
		inputLimits: { images: IMAGE_LIMITS },
		contextWindow: spec.contextWindow,
		maxTokens: spec.maxTokens,
	};
}

/** Static catalog registered at startup. */
export function staticModels(baseUrl: string): GigaChatChatModel[] {
	return KNOWN_MODELS.map((spec) => buildModel(spec, baseUrl));
}

/** Model ids that are not chat models and must be filtered out of `GET /models`. */
function isNonChatModel(id: string, type: string | undefined): boolean {
	if (type === "embedder" || type === "aicheck") return true;
	return /embedding|gigar|gigacheck/i.test(id);
}

/** The models endpoint reports ids such as `GigaChat:2.0.28.2`. */
function normalizeModelId(id: string): string {
	const base = id.split(":")[0];
	return (base ?? id).trim();
}

export interface DiscoverModelsOptions {
	/** Stored credential; the Authorization key is exchanged for an access token when needed. */
	credential?: { type: "api_key"; key?: string; env?: Record<string, string> };
	baseUrl?: string;
	authUrl?: string;
	signal?: AbortSignal;
	fetchImpl?: typeof globalThis.fetch;
}

/**
 * Fetch the catalog available to the credential (`GET /models`) and merge it
 * with the documented specs. Unknown ids get documented defaults so new models
 * still work.
 */
export async function discoverModels(options: DiscoverModelsOptions = {}): Promise<GigaChatChatModel[]> {
	const baseUrl = options.baseUrl ?? DEFAULT_BASE_URL;
	const authUrl = options.authUrl ?? DEFAULT_AUTH_URL;
	const fetchImpl = options.fetchImpl ?? globalThis.fetch;

	const resolved = await resolveKey({
		credential: options.credential,
		readEnv: (name) => readProcessEnv(name),
	});
	if (!resolved) {
		throw new Error(`GigaChat is not configured: store an Authorization key with /login gigachat or set ${ENV.credentials}.`);
	}

	const accessToken =
		resolved.accessToken ??
		(
			await getAccessToken({
				authorizationKey: normalizeAuthorizationKey(resolved.authorizationKey ?? ""),
				scope: resolved.scope,
				authUrl,
				signal: options.signal,
				fetchImpl,
			})
		).accessToken;

	options.signal?.throwIfAborted();

	const response = await fetchImpl(
		`${baseUrl.replace(/\/+$/, "")}/models`,
		withGigaChatTrust({
			method: "GET",
			headers: gigaChatHeaders({ apiKey: accessToken, extra: { Accept: "application/json" } }),
			signal: options.signal,
		}),
	);
	if (!response.ok) {
		throw new Error(`GigaChat model discovery failed (${response.status} ${response.statusText})`);
	}

	let payload: { data?: { id?: unknown; type?: unknown }[] };
	try {
		payload = (await response.json()) as typeof payload;
	} catch {
		throw new Error("GigaChat model discovery returned invalid JSON.");
	}
	const specs = new Map<string, ModelSpec>(KNOWN_MODELS.map((spec) => [spec.id, spec]));
	const discovered: GigaChatChatModel[] = [];
	const seen = new Set<string>();

	const entries = Array.isArray(payload.data) ? payload.data : [];
	for (const entry of entries) {
		if (!entry || typeof entry.id !== "string") continue;
		const id = normalizeModelId(entry.id);
		if (id.length === 0 || seen.has(id)) continue;
		const type = typeof entry.type === "string" ? entry.type : undefined;
		if (isNonChatModel(id, type)) continue;
		seen.add(id);
		const spec = specs.get(id) ?? {
			id,
			name: id,
			contextWindow: CONTEXT_WINDOW,
			maxTokens: MAX_OUTPUT_TOKENS,
		};
		discovered.push(buildModel(spec, baseUrl));
	}

	if (discovered.length === 0) return staticModels(baseUrl);

	// Keep documented ordering first, then anything the service returned additionally.
	const byId = new Map(discovered.map((model) => [model.id, model]));
	const ordered = KNOWN_MODELS.map((spec) => byId.get(spec.id)).filter((model): model is GigaChatChatModel => Boolean(model));
	for (const model of discovered) {
		if (!ordered.some((candidate) => candidate.id === model.id)) ordered.push(model);
	}
	return ordered;
}