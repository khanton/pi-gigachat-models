/**
 * `/gigachat-image` — the user-facing entry point for GigaChat image generation.
 *
 * Pi's built-in `imagegen` tool targets OpenAI and cannot see provider image
 * models, so the command bridges the gap: it asks `gigachat/GigaChat-Image` for a
 * picture through the session's model registry (which resolves the credential the
 * same way chat does), writes the result into the working directory and shows it
 * in the transcript.
 *
 * The picture reaches the terminal through a custom session entry, not through a
 * custom message: entries stay out of LLM context, so a generated image is never
 * re-sent to GigaChat on later turns and the session file keeps paths instead of
 * base64.
 */

import { readFileSync } from "node:fs";
import { writeFile } from "node:fs/promises";
import { join } from "node:path";

import type { AssistantImages, ImageApi, ImageContent, ImageModel, ImagesContext } from "@earendil-works/pi-ai";
import type { EntryRenderer, ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { Box, Image, Spacer, Text, getCapabilities, getImageDimensions, imageFallback } from "@earendil-works/pi-tui";

import { PROVIDER_ID } from "./constants.ts";
import { IMAGE_MODEL_ID } from "./imagegen.ts";

/** Slash command name, without the leading slash. */
export const IMAGE_COMMAND = "gigachat-image";

/**
 * Key of the custom session entry that carries the result. It is also the key of
 * the footer status line, which is why both use the same readable name.
 */
export const IMAGE_ENTRY_TYPE = "gigachat-image";

/** Prefix of every written file, so generated pictures are easy to find. */
export const FILE_PREFIX = "gigachat-image";

/** A picture that was written to disk. */
export interface SavedImage {
	/** Absolute path of the written file. */
	path: string;
	/** MIME type the provider declared for the picture. */
	mimeType: string;
	/** Size of the decoded picture in bytes. */
	bytes: number;
}

/** Payload of the custom entry rendered in the transcript. */
export interface ImageEntryData {
	/** Prompt the user asked for, shown as the entry title. */
	prompt: string;
	/** Pictures that were produced and saved. */
	images: SavedImage[];
}

/**
 * The slice of an `ExtensionCommandContext` the command needs. Narrowing it keeps
 * the module testable with a plain object and documents which parts of the
 * context the command depends on.
 */
export interface ImageCommandContext {
	modelRegistry: {
		getModelOfType(type: "image", provider: string, id: string): ImageModel<ImageApi> | undefined;
		generateImages(
			model: ImageModel<ImageApi>,
			context: ImagesContext,
			options?: { signal?: AbortSignal },
		): Promise<AssistantImages>;
	};
	ui: {
		notify(message: string, type?: "info" | "warning" | "error"): void;
		setStatus(key: string, text: string | undefined): void;
	};
	/** Directory the pictures are written to. */
	cwd: string;
	/** Aborted when the user interrupts the command. */
	signal: AbortSignal | undefined;
}

/** How many decoded pictures the renderer keeps in memory. */
const IMAGE_CACHE_LIMIT = 16;

const imageCache = new Map<string, string>();

/** Drop the renderer's decoded-image cache. Used by tests. */
export function clearImageCache(): void {
	imageCache.clear();
}

/**
 * File extension for a MIME type, taken from the subtype: `image/jpeg` becomes
 * `jpg`, `image/svg+xml` becomes `svg`. An unknown type falls back to `bin` so the
 * file is still saved instead of failing the command.
 */
export function extensionFor(mimeType: string): string {
	const subtype = mimeType.split("/")[1]?.toLowerCase() ?? "";
	const base = subtype.split(/[+;]/)[0]?.trim() ?? "";
	if (base === "jpeg") return "jpg";
	if (base === "svg+xml" || base === "svg") return "svg";
	return /^[a-z0-9]+$/.test(base) ? base : "bin";
}

/** `YYYYMMDD-HHmmss` in local time, so file names sort chronologically. */
export function formatStamp(date: Date): string {
	const pad = (value: number): string => String(value).padStart(2, "0");
	const day = `${date.getFullYear()}${pad(date.getMonth() + 1)}${pad(date.getDate())}`;
	const time = `${pad(date.getHours())}${pad(date.getMinutes())}${pad(date.getSeconds())}`;
	return `${day}-${time}`;
}

/** `gigachat-image-20250607-153012-1.jpg`; the index keeps multiple results apart. */
export function imageFileName(options: { stamp: string; index: number; mimeType: string }): string {
	return `${FILE_PREFIX}-${options.stamp}-${options.index + 1}.${extensionFor(options.mimeType)}`;
}

/** Decoded byte size of a base64 payload. */
export function base64Bytes(data: string): number {
	return Buffer.from(data, "base64").length;
}

/**
 * Write every generated picture into `cwd`.
 *
 * Files are named by {@link imageFileName} and never overwrite an earlier run,
 * because the name carries the second the command ran and the picture index.
 */
export async function saveImages(
	images: readonly ImageContent[],
	options: { cwd: string; stamp: string },
): Promise<SavedImage[]> {
	const saved: SavedImage[] = [];
	for (const [index, block] of images.entries()) {
		const path = join(options.cwd, imageFileName({ stamp: options.stamp, index, mimeType: block.mimeType }));
		// `wx` refuses to clobber a file; a repeated second is the only way to collide,
		// and failing loudly beats silently replacing someone's picture.
		await writeFile(path, Buffer.from(block.data, "base64"), { mode: 0o644, flag: "wx" });
		saved.push({ path, mimeType: block.mimeType, bytes: base64Bytes(block.data) });
	}
	return saved;
}

/** Base64 of a saved picture, read once per path. */
function cachedBase64(path: string): string | undefined {
	const cached = imageCache.get(path);
	if (cached !== undefined) return cached;
	try {
		const data = readFileSync(path).toString("base64");
		imageCache.set(path, data);
		// The cache exists to avoid re-reading on every re-render, not to hold a
		// gallery: drop the oldest entry once it is full.
		while (imageCache.size > IMAGE_CACHE_LIMIT) {
			const oldest = imageCache.keys().next();
			if (oldest.done) break;
			imageCache.delete(oldest.value);
		}
		return data;
	} catch {
		return undefined;
	}
}

function formatBytes(bytes: number): string {
	if (bytes < 1024) return `${bytes} B`;
	if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} kB`;
	return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

/**
 * Renderer for the result entry: the prompt, the saved paths, and the pictures
 * themselves when the terminal can draw them.
 *
 * Every step degrades to text, so a terminal without image support or a file that
 * was deleted after the run still produces a readable entry.
 */
export function createImageEntryRenderer(): EntryRenderer<ImageEntryData> {
	return (entry, _options, theme) => {
		const data = entry.data;
		if (!data || !Array.isArray(data.images) || data.images.length === 0) return undefined;

		// Custom entry renderers get no padding option from the host, so the box
		// supplies the same one-cell inset the built-in message boxes use.
		const box = new Box(1, 1, (text) => theme.bg("customMessageBg", text));
		const label = theme.bold(theme.fg("customMessageLabel", `[${IMAGE_COMMAND}]`));
		box.addChild(new Text(`${label} ${theme.fg("customMessageText", data.prompt)}`, 0, 0));

		const supportsImages = getCapabilities().images;
		for (const picture of data.images) {
			const fileName = picture.path.split("/").pop() ?? picture.path;
			const meta = `${fileName} · ${picture.mimeType} · ${formatBytes(picture.bytes)}`;
			box.addChild(new Spacer(1));
			box.addChild(new Text(theme.fg("muted", meta), 0, 0));

			const base64 = cachedBase64(picture.path);
			if (base64 && supportsImages) {
				box.addChild(new Spacer(1));
				box.addChild(
					new Image(base64, picture.mimeType, {
						fallbackColor: (text) => theme.fg("muted", text),
					}),
				);
				continue;
			}

			const dimensions = base64 ? (getImageDimensions(base64, picture.mimeType) ?? undefined) : undefined;
			const fallback = imageFallback(picture.mimeType, dimensions, fileName);
			box.addChild(new Text(theme.fg("dim", fallback), 0, 0));
		}
		return box;
	};
}

/** Image blocks of a generation result, in order. */
function imageBlocks(output: readonly { type: string }[]): ImageContent[] {
	return output.filter((block): block is ImageContent => block.type === "image");
}

function errorMessage(error: unknown): string {
	return error instanceof Error ? error.message : String(error);
}

/**
 * Result of one generation attempt, shared by the command and the tool.
 *
 * A discriminated union keeps the two surfaces from inventing their own wording:
 * both turn the same failure into their own kind of message, and neither has to
 * re-implement the model lookup or the save call.
 */
export type GenerationOutcome =
	| { ok: true; images: SavedImage[]; blocks: ImageContent[] }
	| { ok: false; message: string; severity: "warning" | "error" };

/**
 * Generate a picture and write it into `cwd`.
 *
 * Never throws: an empty or failed result, a missing model and a write error all
 * come back as `{ ok: false }` with a message that names the next step.
 */
export async function generateImageFiles(
	prompt: string,
	ctx: Pick<ImageCommandContext, "modelRegistry" | "cwd" | "signal">,
	options: { onStart?: () => void } = {},
): Promise<GenerationOutcome> {
	const model = ctx.modelRegistry.getModelOfType("image", PROVIDER_ID, IMAGE_MODEL_ID);
	if (!model) {
		return {
			ok: false,
			severity: "error",
			message: `GigaChat: модель изображений ${PROVIDER_ID}/${IMAGE_MODEL_ID} не зарегистрирована — переустановите пакет или выполните /reload.`,
		};
	}

	// Progress only starts once the model exists, so a misconfigured install does
	// not flash a "generating" status for a request that never leaves the process.
	options.onStart?.();

	let result: Awaited<ReturnType<typeof ctx.modelRegistry.generateImages>>;
	try {
		result = await ctx.modelRegistry.generateImages(
			model,
			{ input: [{ type: "text", text: prompt }] },
			{ ...(ctx.signal ? { signal: ctx.signal } : {}) },
		);
	} catch (error) {
		return { ok: false, severity: "error", message: `GigaChat: запрос генерации не удался — ${errorMessage(error)}` };
	}

	if (result.stopReason === "aborted") {
		return { ok: false, severity: "warning", message: "GigaChat: генерация прервана." };
	}
	if (result.stopReason !== "stop") {
		const detail = result.errorMessage ?? "сервис не объяснил причину";
		return { ok: false, severity: "error", message: `GigaChat: изображение не создано — ${detail}` };
	}

	const blocks = imageBlocks(result.output);
	if (blocks.length === 0) {
		return {
			ok: false,
			severity: "error",
			message: "GigaChat: сервис завершил запрос, но не вернул ни одной картинки. Попробуйте более явный промпт.",
		};
	}

	try {
		const saved = await saveImages(blocks, { cwd: ctx.cwd, stamp: formatStamp(new Date()) });
		return { ok: true, images: saved, blocks };
	} catch (error) {
		return { ok: false, severity: "error", message: `GigaChat: изображение получено, но не сохранено — ${errorMessage(error)}` };
	}
}

/**
 * Run one generation and present the result.
 *
 * Shared by the command handler and by tests; it never throws, because the only
 * useful behaviour for a slash command is a message in the transcript.
 */
export async function runImageCommand(
	pi: Pick<ExtensionAPI, "appendEntry">,
	prompt: string,
	ctx: Pick<ImageCommandContext, "modelRegistry" | "ui" | "cwd" | "signal">,
): Promise<void> {
	let started = false;
	try {
		const outcome = await generateImageFiles(prompt, ctx, {
			onStart: () => {
				started = true;
				ctx.ui.setStatus(IMAGE_ENTRY_TYPE, "GigaChat: генерирую изображение…");
			},
		});
		if (!outcome.ok) {
			ctx.ui.notify(outcome.message, outcome.severity);
			return;
		}

		pi.appendEntry<ImageEntryData>(IMAGE_ENTRY_TYPE, { prompt, images: outcome.images });
		const paths = outcome.images.map((picture) => picture.path).join(", ");
		ctx.ui.notify(`GigaChat: изображение сохранено — ${paths}`, "info");
	} finally {
		// Clear only a status that was actually set: an unregistered model never
		// reaches the progress callback, and a stray clear would rewrite the footer.
		if (started) ctx.ui.setStatus(IMAGE_ENTRY_TYPE, undefined);
	}
}

/**
 * Register `/gigachat-image` and its transcript renderer.
 *
 * The prompt comes from the command argument; without one the editor opens, which
 * is the only practical way to type a multi-line prompt. A mode without UI gets
 * the usage line instead of a silent no-op.
 */
export function registerImageCommand(pi: ExtensionAPI): void {
	pi.registerEntryRenderer<ImageEntryData>(IMAGE_ENTRY_TYPE, createImageEntryRenderer());

	pi.registerCommand(IMAGE_COMMAND, {
		description: "Сгенерировать изображение в GigaChat (usage: /gigachat-image <промпт>)",
		handler: async (args, ctx) => {
			let prompt = args.trim();
			if (prompt.length === 0) {
				if (!ctx.hasUI) {
					ctx.ui.notify("Использование: /gigachat-image <промпт>", "error");
					return;
				}
				const edited = await ctx.ui.editor("GigaChat: опишите изображение");
				prompt = edited?.trim() ?? "";
				if (prompt.length === 0) {
					ctx.ui.notify("GigaChat: промпт не задан, генерация отменена.", "warning");
					return;
				}
			}

			await runImageCommand(pi, prompt, ctx);
		},
	});
}
