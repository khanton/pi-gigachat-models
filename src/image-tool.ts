/**
 * `gigachat_image` — the image generator the model itself can call.
 *
 * `/gigachat-image` only helps a user who remembers it. The natural request —
 * "создай изображение медведя на велосипеде" — otherwise reaches Pi's built-in
 * `imagegen` tool, which targets OpenAI and cannot see a provider image model. The
 * tool closes that gap: the model calls it, and the result carries the pictures so
 * the default renderer shows them inline.
 *
 * Because the same session may also offer `imagegen`, the module keeps that tool
 * out of the active set while a GigaChat model is the active one, and puts it back
 * when the user switches provider.
 */

import type { Api, Model } from "@earendil-works/pi-ai";
import type { ExtensionAPI, ExtensionToolContext } from "@earendil-works/pi-coding-agent";
import { Type } from "typebox";

import { PROVIDER_ID } from "./constants.ts";
import { type SavedImage, generateImageFiles } from "./image-command.ts";

/** Tool name the model calls. */
export const IMAGE_TOOL = "gigachat_image";

/** Pi's OpenAI-backed image tool, which cannot serve a GigaChat session. */
export const OPENAI_IMAGE_TOOL = "imagegen";

/** Details kept for the UI and for tests; not sent to the model. */
export interface ImageToolDetails {
	prompt: string;
	images: SavedImage[];
}

const PARAMETERS = Type.Object({
	prompt: Type.String({
		minLength: 1,
		description:
			"What to draw, in natural language: subject, style, composition and details, for example " +
			"\"акварель: бурый медведь едет на красном велосипеде по лесной тропинке\".",
	}),
});

/**
 * Whether the active model belongs to the GigaChat provider, which is the case in
 * which `imagegen` cannot serve the session and should step aside.
 */
export function isGigaChatModel(model: Model<Api> | undefined): boolean {
	return model?.provider === PROVIDER_ID;
}

/**
 * Keep the active tool set consistent with the active provider.
 *
 * With a GigaChat model active, `imagegen` is removed and remembered; with any
 * other provider active, a previously removed tool is put back if it is still
 * registered. A session that never had `imagegen` is left untouched, and an error
 * from `setActiveTools` must not break the session.
 */
export function syncImageTools(
	pi: Pick<ExtensionAPI, "getActiveTools" | "getAllTools" | "setActiveTools">,
	model: Model<Api> | undefined,
	state: { suppressed: boolean },
): void {
	const active = pi.getActiveTools();
	const hasImagegen = active.includes(OPENAI_IMAGE_TOOL);

	if (isGigaChatModel(model)) {
		if (!hasImagegen) return;
		pi.setActiveTools(active.filter((name) => name !== OPENAI_IMAGE_TOOL));
		state.suppressed = true;
		return;
	}

	if (!state.suppressed) return;
	state.suppressed = false;
	if (hasImagegen) return;
	// Restore only a tool that still exists: a provider may have been removed,
	// and naming an unregistered tool in the active list does nothing useful.
	if (!pi.getAllTools().some((tool) => tool.name === OPENAI_IMAGE_TOOL)) return;
	pi.setActiveTools([...active, OPENAI_IMAGE_TOOL]);
}

/** Build the tool definition; separated from registration so tests can inspect it. */
export function imageToolDefinition() {
	return {
		name: IMAGE_TOOL,
		label: "GigaChat Image",
		description:
			"Generate an image with GigaChat from a text prompt. The GigaChat image model is the one configured " +
			"for this session; use this tool instead of any other image tool. Writes each picture into the working " +
			"directory and returns it inline.",
		promptSnippet: "Generate images with GigaChat (the image model of this session)",
		promptGuidelines: [
			"Use gigachat_image whenever the user asks to create, draw, render or make a picture, illustration, diagram or logo; GigaChat is the image generator for this session and other image tools cannot see its model.",
			"If gigachat_image reports that GigaChat has no credential, tell the user to run /login gigachat instead of quietly using another image tool.",
			"gigachat_image writes each picture into the working directory; report the saved paths it returns.",
		],
		parameters: PARAMETERS,
		async execute(
			_toolCallId: string,
			params: { prompt: string },
			signal: AbortSignal | undefined,
			_onUpdate: unknown,
			ctx: ExtensionToolContext,
		) {
			const outcome = await generateImageFiles(params.prompt, {
				modelRegistry: ctx.modelRegistry,
				cwd: ctx.cwd,
				signal: signal ?? ctx.signal,
			});

			if (!outcome.ok) {
				return {
					content: [{ type: "text" as const, text: outcome.message }],
					details: { prompt: params.prompt, images: [] } satisfies ImageToolDetails,
					isError: true,
				};
			}

			const paths = outcome.images.map((picture) => picture.path).join("\n");
			const count = outcome.images.length === 1 ? "1 изображение" : `${outcome.images.length} изображения`;
			return {
				content: [
					{ type: "text" as const, text: `GigaChat: ${count} сохранено в\n${paths}` },
					...outcome.blocks,
				],
				details: { prompt: params.prompt, images: outcome.images } satisfies ImageToolDetails,
			};
		},
	};
}

/**
 * Register the tool and the provider-dependent tool-set synchronisation.
 *
 * The tool stays registered even without a credential: `/login gigachat` can
 * happen at any time and Pi fires no event for it, so reporting the missing
 * credential as the tool result is more useful than hiding the tool until restart.
 */
export function registerImageTool(pi: ExtensionAPI): void {
	pi.registerTool(imageToolDefinition() as never);

	const state = { suppressed: false };
	const sync = (model: Model<Api> | undefined): void => {
		try {
			syncImageTools(pi, model, state);
		} catch {
			// A tool-set change is a convenience; never fail a session over it.
		}
	};

	pi.on("session_start", (_event, ctx) => sync(ctx.model));
	pi.on("model_select", (event) => sync(event.model));
}
