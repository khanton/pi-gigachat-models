/**
 * pi-gigachat-models — GigaChat provider for pi.
 *
 * Wire protocol: GigaChat's Chat Completions variant (legacy `functions` tool
 * calls, SSE token streaming), see https://developers.sber.ru/docs/files/openapi/gigachat/api.yml
 *
 * Authentication: `/login gigachat` stores the Authorization key from the
 * GigaChat API console. Access tokens are derived from it automatically.
 *
 * Usage:
 *   pi -e ./                       # try this directory without installing
 *   pi install ./                  # install into the personal package list
 *   /login gigachat                # store the Authorization key
 *   /model gigachat/GigaChat-2-Max # select a model
 *   /gigachat-image медведь на велосипеде # generate a picture into the cwd
 */

import { createProvider, type Provider } from "@earendil-works/pi-ai";
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";

import { createGigaChatAuth } from "./auth.ts";
import { API_ID, DEFAULT_AUTH_URL, DEFAULT_BASE_URL, ENV, PROVIDER_ID, PROVIDER_NAME } from "./constants.ts";
import { gigaChatImages, gigachatImageModel } from "./imagegen.ts";
import { registerImageCommand } from "./image-command.ts";
import { registerImageTool } from "./image-tool.ts";
import { discoverModels, staticModels } from "./models.ts";
import { gigaChatStreams } from "./stream.ts";

export interface GigaChatProviderOptions {
	/** REST root override, defaults to `GIGACHAT_BASE_URL` or the public endpoint. */
	baseUrl?: string;
	/** OAuth endpoint override, defaults to `GIGACHAT_AUTH_URL` or the public endpoint. */
	authUrl?: string;
	/** Injection point for tests. */
	fetchImpl?: typeof globalThis.fetch;
}

/**
 * Build the GigaChat provider: Authorization-key auth, the documented model
 * catalog, live model discovery and the GigaChat chat implementation.
 */
export function createGigaChatProvider(options: GigaChatProviderOptions = {}) {
	const baseUrl = options.baseUrl ?? process.env[ENV.baseUrl] ?? DEFAULT_BASE_URL;
	const authUrl = options.authUrl ?? process.env[ENV.authUrl] ?? DEFAULT_AUTH_URL;
	const fetchImpl = options.fetchImpl;

	return createProvider<typeof API_ID>({
		id: PROVIDER_ID,
		name: PROVIDER_NAME,
		baseUrl,
		auth: { apiKey: createGigaChatAuth({ authUrl, ...(fetchImpl ? { fetchImpl } : {}) }) },
		models: [...staticModels(baseUrl), gigachatImageModel(baseUrl)],
		async fetchModels(context) {
			const credential = context.credential?.type === "api_key" ? context.credential : undefined;
			const discovered = await discoverModels({
				...(credential ? { credential } : {}),
				baseUrl,
				authUrl,
				signal: context.signal,
				...(fetchImpl ? { fetchImpl } : {}),
			});
			// The discovery endpoint lists chat models only; keep the image model
			// in the overlay so a refresh cannot drop it from the catalog.
			return [...discovered, gigachatImageModel(baseUrl)];
		},
		api: gigaChatStreams,
		images: gigaChatImages,
	});
}

export default function gigachat(pi: ExtensionAPI): void {
	const provider: Provider = createGigaChatProvider();
	pi.registerProvider(provider);
	registerImageCommand(pi);
	registerImageTool(pi);
}