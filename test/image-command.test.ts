/**
 * Tests for the `/gigachat-image` command.
 *
 * The handler is exercised through a fake `ExtensionAPI` and a fake command
 * context, so nothing here talks to GigaChat or to the HTTP layer; generation is
 * whatever `ctx.modelRegistry.generateImages` is stubbed to return.
 */

import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { readdir } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";

import type { AssistantImages, ImageContent, ImageModel } from "@earendil-works/pi-ai";
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";

import {
	base64Bytes,
	clearImageCache,
	createImageEntryRenderer,
	extensionFor,
	formatStamp,
	IMAGE_COMMAND,
	IMAGE_ENTRY_TYPE,
	imageFileName,
	registerImageCommand,
	runImageCommand,
	saveImages,
} from "../src/image-command.ts";

const PNG_BASE64 = Buffer.from(new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])).toString("base64");

interface Notified {
	message: string;
	type?: "info" | "warning" | "error";
}

interface FakeContext {
	notifications: Notified[];
	statuses: { key: string; text: string | undefined }[];
	editorCalls: string[];
	editorResult: string | undefined;
	hasUI: boolean;
	cwd: string;
	model: ImageModel<"image"> | undefined;
	generated: AnalysisContext[];
	response: AssistantImages | Error;
	ctx: {
		modelRegistry: {
			getModelOfType: (type: string, provider: string, id: string) => ImageModel<"image"> | undefined;
			generateImages: (
				model: ImageModel<"image">,
				context: { input: { type: string }[] },
				options?: { signal?: AbortSignal },
			) => Promise<AssistantImages>;
		};
		ui: {
			notify: (message: string, type?: "info" | "warning" | "error") => void;
			setStatus: (key: string, text: string | undefined) => void;
		};
		cwd: string;
		hasUI: boolean;
		signal: AbortSignal | undefined;
	};
}

type AnalysisContext = { input: { type: string }[] };

const MODEL = { provider: "gigachat", id: "GigaChat-Image" } as unknown as ImageModel<"image">;

function fakeContext(options: { cwd: string; response?: AssistantImages | Error } = { cwd: tmpdir() }): FakeContext {
	const state: FakeContext = {
		notifications: [],
		statuses: [],
		editorCalls: [],
		editorResult: undefined,
		hasUI: true,
		cwd: options.cwd,
		model: MODEL,
		generated: [],
		response: options.response ?? successResponse([{ type: "image", data: PNG_BASE64, mimeType: "image/png" }]),
		ctx: undefined as unknown as FakeContext["ctx"],
	};

	state.ctx = {
		modelRegistry: {
			getModelOfType: (_type, _provider, _id) => state.model,
			generateImages: async (model, context) => {
				state.generated.push(context as AnalysisContext);
				if (state.response instanceof Error) throw state.response;
				return state.response;
			},
		},
		ui: {
			notify: (message, type) => state.notifications.push({ message, ...(type ? { type } : {}) }),
			setStatus: (key, text) => state.statuses.push({ key, text }),
		},
		get cwd() {
			return state.cwd;
		},
		get hasUI() {
			return state.hasUI;
		},
		signal: undefined,
	};
	return state;
}

function successResponse(output: ImageContent[]): AssistantImages {
	return {
		api: "gigachat-images",
		provider: "gigachat",
		model: "GigaChat-Image",
		output,
		stopReason: "stop",
		timestamp: Date.now(),
	};
}

function errorResponse(message: string, stopReason: "error" | "aborted" = "error"): AssistantImages {
	return {
		api: "gigachat-images",
		provider: "gigachat",
		model: "GigaChat-Image",
		output: [],
		stopReason,
		errorMessage: message,
		timestamp: Date.now(),
	};
}

interface FakePi {
	commands: { name: string; description?: string; handler: (args: string, ctx: unknown) => Promise<void> }[];
	entries: { customType: string; data: unknown }[];
	renderers: string[];
}

function fakePi(): { pi: ExtensionAPI; state: FakePi } {
	const state: FakePi = { commands: [], entries: [], renderers: [] };
	const pi = {
		registerCommand: (name: string, options: { description?: string; handler: (args: string, ctx: unknown) => Promise<void> }) => {
			state.commands.push({ name, ...options });
		},
		registerEntryRenderer: (customType: string) => {
			state.renderers.push(customType);
		},
		appendEntry: (customType: string, data?: unknown) => {
			state.entries.push({ customType, data });
		},
	} as unknown as ExtensionAPI;
	return { pi, state };
}

function withTempDir(run: (dir: string) => Promise<void>): () => Promise<void> {
	return async () => {
		const dir = mkdtempSync(join(tmpdir(), "gigachat-image-command-"));
		try {
			await run(dir);
		} finally {
			rmSync(dir, { recursive: true, force: true });
		}
	};
}

test("extensionFor maps MIME subtypes to file extensions", () => {
	assert.equal(extensionFor("image/jpeg"), "jpg");
	assert.equal(extensionFor("image/png"), "png");
	assert.equal(extensionFor("image/webp"), "webp");
	assert.equal(extensionFor("image/svg+xml"), "svg");
	assert.equal(extensionFor("image/"), "bin");
	assert.equal(extensionFor("application/octet-stream"), "bin");
});

test("imageFileName carries the stamp and a one-based index", () => {
	assert.equal(
		imageFileName({ stamp: "20250607-153012", index: 0, mimeType: "image/jpeg" }),
		"gigachat-image-20250607-153012-1.jpg",
	);
	assert.equal(
		imageFileName({ stamp: "20250607-153012", index: 1, mimeType: "image/png" }),
		"gigachat-image-20250607-153012-2.png",
	);
});

test("formatStamp pads every component", () => {
	assert.equal(formatStamp(new Date(2025, 0, 2, 3, 4, 5)), "20250102-030405");
});

test("base64Bytes reports the decoded size", () => {
	assert.equal(base64Bytes(PNG_BASE64), 8);
});

test(
	"saveImages writes one file per picture with the MIME extension",
	withTempDir(async (cwd) => {
		const saved = await saveImages(
			[
				{ type: "image", data: PNG_BASE64, mimeType: "image/png" },
				{ type: "image", data: PNG_BASE64, mimeType: "image/jpeg" },
			],
			{ cwd, stamp: "20250607-153012" },
		);

		assert.deepEqual(
			saved.map((picture) => picture.path),
			[join(cwd, "gigachat-image-20250607-153012-1.png"), join(cwd, "gigachat-image-20250607-153012-2.jpg")],
		);
		assert.equal(saved[0]?.bytes, 8);
		assert.deepEqual(readFileSync(saved[0]!.path), Buffer.from(PNG_BASE64, "base64"));
		assert.deepEqual(await readdir(cwd), ["gigachat-image-20250607-153012-1.png", "gigachat-image-20250607-153012-2.jpg"]);
	}),
);

test(
	"saveImages refuses to overwrite an existing file",
	withTempDir(async (cwd) => {
		const name = "gigachat-image-20250607-153012-1.png";
		writeFileSync(join(cwd, name), "keep me");
		await assert.rejects(
			saveImages([{ type: "image", data: PNG_BASE64, mimeType: "image/png" }], { cwd, stamp: "20250607-153012" }),
		);
		assert.equal(readFileSync(join(cwd, name), "utf8"), "keep me");
	}),
);

test("registerImageCommand registers the command and its renderer once", () => {
	const { pi, state } = fakePi();
	registerImageCommand(pi);
	registerImageCommand(pi);

	assert.deepEqual(state.renderers, [IMAGE_ENTRY_TYPE, IMAGE_ENTRY_TYPE]);
	assert.equal(state.commands.length, 2);
	const command = state.commands[0]!;
	assert.equal(command.name, IMAGE_COMMAND);
	assert.match(command.description ?? "", /gigachat-image/);
});

test(
	"handler generates from the argument and shows the result without a turn",
	withTempDir(async (cwd) => {
		const { pi, state } = fakePi();
		registerImageCommand(pi);
		const fake = fakeContext({ cwd });

		await state.commands[0]!.handler("  медведь на велосипеде  ", fake.ctx);

		assert.equal(fake.generated.length, 1);
		assert.deepEqual(fake.generated[0]?.input, [{ type: "text", text: "медведь на велосипеде" }]);
		assert.equal(state.entries.length, 1);
		assert.equal(state.entries[0]?.customType, IMAGE_ENTRY_TYPE);
		const data = state.entries[0]?.data as { prompt: string; images: { path: string; mimeType: string }[] };
		assert.equal(data.prompt, "медведь на велосипеде");
		assert.equal(data.images.length, 1);
		assert.equal(data.images[0]?.mimeType, "image/png");
		assert.deepEqual(await readdir(cwd), [data.images[0]!.path.split("/").pop()!]);
		assert.equal(fake.notifications.at(-1)?.type, "info");
		assert.match(fake.notifications.at(-1)?.message ?? "", /сохранено/);
		assert.deepEqual(fake.statuses, [
			{ key: IMAGE_ENTRY_TYPE, text: "GigaChat: генерирую изображение…" },
			{ key: IMAGE_ENTRY_TYPE, text: undefined },
		]);
	}),
);

test(
	"handler falls back to the editor when no argument is given",
	withTempDir(async (cwd) => {
		const fake = fakeContext({ cwd });
		const { pi, state } = fakePi();
		registerImageCommand(pi);

		let editedTitle = "";
		(fake.ctx.ui as { editor?: (title: string, prefill?: string) => Promise<string | undefined> }).editor = async (title) => {
			editedTitle = title;
			return "кот в космосе";
		};

		await state.commands[0]!.handler("", fake.ctx);

		assert.match(editedTitle, /GigaChat/);
		assert.deepEqual(fake.generated[0]?.input, [{ type: "text", text: "кот в космосе" }]);
		assert.equal(state.entries.length, 1);
	}),
);

test("handler does not generate when the editor is cancelled", async () => {
	const fake = fakeContext();
	const { pi, state } = fakePi();
	registerImageCommand(pi);
	(fake.ctx.ui as { editor?: (title: string, prefill?: string) => Promise<string | undefined> }).editor = async () => undefined;

	await state.commands[0]!.handler("", fake.ctx);

	assert.equal(fake.generated.length, 0);
	assert.equal(state.entries.length, 0);
	assert.equal(fake.notifications.at(-1)?.type, "warning");
});

test("handler reports the usage when no UI is available", async () => {
	const fake = fakeContext();
	fake.hasUI = false;
	const { pi, state } = fakePi();
	registerImageCommand(pi);

	await state.commands[0]!.handler("   ", fake.ctx);

	assert.equal(fake.generated.length, 0);
	assert.equal(state.entries.length, 0);
	assert.deepEqual(fake.notifications, [{ message: "Использование: /gigachat-image <промпт>", type: "error" }]);
});

test("handler reports a missing credential without writing a file", async () => {
	const fake = fakeContext({
		cwd: tmpdir(),
		response: errorResponse("GigaChat image generation requires an access token; run /login gigachat."),
	});
	const { pi, state } = fakePi();
	registerImageCommand(pi);

	await state.commands[0]!.handler("медведь", fake.ctx);

	assert.equal(state.entries.length, 0);
	assert.match(fake.notifications.at(-1)?.message ?? "", /\/login gigachat/);
	assert.equal(fake.notifications.at(-1)?.type, "error");
	assert.deepEqual(fake.statuses.at(-1), { key: IMAGE_ENTRY_TYPE, text: undefined });
});

test("handler reports an unregistered image model", async () => {
	const fake = fakeContext();
	fake.model = undefined;
	const { pi, state } = fakePi();
	registerImageCommand(pi);

	await state.commands[0]!.handler("медведь", fake.ctx);

	assert.equal(fake.generated.length, 0);
	assert.equal(state.entries.length, 0);
	assert.match(fake.notifications[0]?.message ?? "", /не зарегистрирована/);
	assert.deepEqual(fake.statuses, []);
});

test("handler reports an empty result", async () => {
	const fake = fakeContext({ cwd: tmpdir(), response: successResponse([]) });
	const { pi, state } = fakePi();
	registerImageCommand(pi);

	await state.commands[0]!.handler("медведь", fake.ctx);

	assert.equal(state.entries.length, 0);
	assert.equal(fake.notifications.at(-1)?.type, "error");
	assert.match(fake.notifications.at(-1)?.message ?? "", /не вернул ни одной картинки/);
});

test("handler reports an aborted generation as a warning", async () => {
	const fake = fakeContext({ cwd: tmpdir(), response: errorResponse("aborted", "aborted") });
	const { pi, state } = fakePi();
	registerImageCommand(pi);

	await state.commands[0]!.handler("медведь", fake.ctx);

	assert.equal(state.entries.length, 0);
	assert.equal(fake.notifications.at(-1)?.type, "warning");
});

test("handler survives generateImages throwing", async () => {
	const fake = fakeContext({ cwd: tmpdir(), response: new Error("boom") });
	const { pi, state } = fakePi();
	registerImageCommand(pi);

	await state.commands[0]!.handler("медведь", fake.ctx);

	assert.equal(state.entries.length, 0);
	assert.match(fake.notifications.at(-1)?.message ?? "", /boom/);
	assert.deepEqual(fake.statuses.at(-1), { key: IMAGE_ENTRY_TYPE, text: undefined });
});

test(
	"runImageCommand saves every image of a multi-image result",
	withTempDir(async (cwd) => {
		const fake = fakeContext({
			cwd,
			response: successResponse([
				{ type: "image", data: PNG_BASE64, mimeType: "image/png" },
				{ type: "image", data: PNG_BASE64, mimeType: "image/jpeg" },
			]),
		});
		const { pi, state } = fakePi();

		await runImageCommand(pi, "два медведя", fake.ctx);

		assert.equal(state.entries.length, 1);
		const data = state.entries[0]?.data as { images: { mimeType: string }[] };
		assert.deepEqual(data.images.map((picture) => picture.mimeType), ["image/png", "image/jpeg"]);
		assert.equal((await readdir(cwd)).length, 2);
		assert.equal(fake.notifications.at(-1)?.type, "info");
	}),
);

/** Minimal stand-ins for the theme tokens the renderer touches. */
const theme = {
	fg: (_color: string, text: string) => text,
	bg: (_color: string, text: string) => text,
	bold: (text: string) => text,
} as never;

test(
	"entry renderer draws the prompt, the paths and the picture",
	withTempDir(async (cwd) => {
		const [picture] = await saveImages([{ type: "image", data: PNG_BASE64, mimeType: "image/png" }], {
			cwd,
			stamp: "20250607-153012",
		});
		const renderer = createImageEntryRenderer();
		const lines = renderer(
			{ customType: IMAGE_ENTRY_TYPE, data: { prompt: "медведь", images: [picture!] } } as never,
			{ expanded: false } as never,
			theme,
		)!
			.render(80)
			.join("\n");

		assert.match(lines, /медведь/);
		assert.match(lines, /gigachat-image-20250607-153012-1\.png/);
		assert.match(lines, /image\/png/);
	}),
);

test("entry renderer degrades to text when the file is gone", async () => {
	clearImageCache();
	const renderer = createImageEntryRenderer();
	const component = renderer(
		{
			customType: IMAGE_ENTRY_TYPE,
			data: {
				prompt: "медведь",
				images: [{ path: "/nonexistent/gigachat-image-1.png", mimeType: "image/png", bytes: 8 }],
			},
		} as never,
		{ expanded: false } as never,
		theme,
	);

	assert.ok(component);
	const lines = component!.render(80).join("\n");
	assert.match(lines, /gigachat-image-1\.png/);
});

test("entry renderer ignores entries without images", () => {
	const renderer = createImageEntryRenderer();
	const component = renderer(
		{ customType: IMAGE_ENTRY_TYPE, data: { prompt: "медведь", images: [] } } as never,
		{ expanded: false } as never,
		theme,
	);
	assert.equal(component, undefined);
});
