/**
 * Tests for the `gigachat_image` tool and the tool-set synchronisation that keeps
 * Pi's OpenAI `imagegen` out of a GigaChat session.
 */

import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { readdir } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";

import type { AssistantImages, ImageContent, ImageModel } from "@earendil-works/pi-ai";

import { IMAGE_ENTRY_TYPE } from "../src/image-command.ts";
import {
	IMAGE_TOOL,
	OPENAI_IMAGE_TOOL,
	imageToolDefinition,
	isGigaChatModel,
	registerImageTool,
	syncImageTools,
} from "../src/image-tool.ts";

const PNG_BASE64 = Buffer.from(new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])).toString("base64");

const MODEL = { provider: "gigachat", id: "GigaChat-Image" } as unknown as ImageModel<"image">;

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

interface ToolContextOptions {
	cwd: string;
	response?: AssistantImages | Error;
	model?: ImageModel<"image"> | undefined;
	signal?: AbortSignal;
}

function toolContext(options: ToolContextOptions) {
	const prompts: string[] = [];
	const ctx = {
		cwd: options.cwd,
		signal: options.signal,
		modelRegistry: {
			getModelOfType: () => ("model" in options ? options.model : MODEL),
			generateImages: async (_model: unknown, context: { input: { type: string; text?: string }[] }) => {
				for (const block of context.input) {
					if (block.type === "text" && typeof block.text === "string") prompts.push(block.text);
				}
				const response = options.response ?? successResponse([{ type: "image", data: PNG_BASE64, mimeType: "image/png" }]);
				if (response instanceof Error) throw response;
				return response;
			},
		},
	};
	return { ctx: ctx as never, prompts };
}

interface FakePi {
	active: string[];
	all: string[];
	calls: string[][];
	handlers: Map<string, (event: unknown, ctx: unknown) => void>;
	tools: { name: string; promptSnippet?: string; promptGuidelines?: string[] }[];
}

function fakePi(active: string[], all = active): { pi: never; state: FakePi } {
	const state: FakePi = { active: [...active], all: [...all], calls: [], handlers: new Map(), tools: [] };
	const pi = {
		getActiveTools: () => [...state.active],
		getAllTools: () => state.all.map((name) => ({ name })),
		setActiveTools: (names: string[]) => {
			state.calls.push([...names]);
			state.active = [...names];
		},
		registerTool: (definition: { name: string; promptSnippet?: string; promptGuidelines?: string[] }) => {
			state.tools.push(definition);
		},
		on: (event: string, handler: (event: unknown, ctx: unknown) => void) => {
			state.handlers.set(event, handler);
		},
	} as unknown as never;
	return { pi, state };
}

function withTempDir(run: (dir: string) => Promise<void>): () => Promise<void> {
	return async () => {
		const dir = mkdtempSync(join(tmpdir(), "gigachat-image-tool-"));
		try {
			await run(dir);
		} finally {
			rmSync(dir, { recursive: true, force: true });
		}
	};
}

test("tool definition names the tool and tells the model to prefer it", () => {
	const definition = imageToolDefinition();

	assert.equal(definition.name, IMAGE_TOOL);
	assert.equal(definition.label, "GigaChat Image");
	assert.match(definition.promptSnippet, /GigaChat/);
	assert.ok(definition.promptGuidelines.some((line) => line.includes(IMAGE_TOOL)));
	assert.ok(definition.promptGuidelines.some((line) => line.includes("/login gigachat")));
	assert.match(definition.description, /instead of any other image tool/);
	assert.equal((definition.parameters as { required?: string[] }).required?.includes("prompt"), true);
});

test(
	"execute saves the picture and returns it inline",
	withTempDir(async (cwd) => {
		const { ctx, prompts } = toolContext({ cwd });
		const definition = imageToolDefinition();

		const result = await definition.execute("call-1", { prompt: "медведь на велосипеде" }, undefined, undefined, ctx);

		assert.deepEqual(prompts, ["медведь на велосипеде"]);
		const text = result.content[0];
		assert.equal(text?.type, "text");
		assert.match(text?.type === "text" ? text.text : "", /сохранено в/);
		const images = result.content.filter((block) => block.type === "image");
		assert.equal(images.length, 1);
		assert.equal(result.isError, undefined);

		const details = result.details as { prompt: string; images: { path: string }[] };
		assert.equal(details.prompt, "медведь на велосипеде");
		assert.deepEqual(await readdir(cwd), [details.images[0]!.path.split("/").pop()!]);
		assert.match(details.images[0]!.path, /gigachat-image-\d{8}-\d{6}-1\.png$/);
	}),
);

test(
	"execute returns an error result when the credential is missing",
	withTempDir(async (cwd) => {
		const { ctx } = toolContext({
			cwd,
			response: errorResponse("GigaChat image generation requires an access token; run /login gigachat."),
		});

		const result = await imageToolDefinition().execute("call-1", { prompt: "медведь" }, undefined, undefined, ctx);

		assert.equal(result.isError, true);
		const text = result.content[0];
		assert.match(text?.type === "text" ? text.text : "", /\/login gigachat/);
		assert.deepEqual(await readdir(cwd), []);
		assert.deepEqual((result.details as { images: unknown[] }).images, []);
	}),
);

test("execute reports an empty result as an error", async () => {
	const { ctx } = toolContext({ cwd: tmpdir(), response: successResponse([]) });

	const result = await imageToolDefinition().execute("call-1", { prompt: "медведь" }, undefined, undefined, ctx);

	assert.equal(result.isError, true);
	const text = result.content[0];
	assert.match(text?.type === "text" ? text.text : "", /не вернул ни одной картинки/);
});

test("execute reports an unexpected throw as an error result", async () => {
	const { ctx } = toolContext({ cwd: tmpdir(), response: new Error("boom") });

	const result = await imageToolDefinition().execute("call-1", { prompt: "медведь" }, undefined, undefined, ctx);

	assert.equal(result.isError, true);
	const text = result.content[0];
	assert.match(text?.type === "text" ? text.text : "", /boom/);
});

test("execute prefers the tool signal over the session signal", async () => {
	const toolSignal = new AbortController().signal;
	const sessionSignal = new AbortController().signal;
	let used: AbortSignal | undefined;
	const { ctx } = toolContext({ cwd: tmpdir(), signal: sessionSignal });
	(ctx as { modelRegistry: { generateImages: unknown } }).modelRegistry.generateImages = async (
		_model: unknown,
		_context: unknown,
		options?: { signal?: AbortSignal },
	) => {
		used = options?.signal;
		return successResponse([{ type: "image", data: PNG_BASE64, mimeType: "image/png" }]);
	};

	await imageToolDefinition().execute("call-1", { prompt: "медведь" }, toolSignal, undefined, ctx);

	assert.equal(used, toolSignal);
});

test("isGigaChatModel compares the provider, not the model id", () => {
	assert.equal(isGigaChatModel({ provider: "gigachat", id: "GigaChat-2-Max" } as never), true);
	assert.equal(isGigaChatModel({ provider: "openai", id: "gpt" } as never), false);
	assert.equal(isGigaChatModel(undefined), false);
});

test("syncImageTools hides imagegen while a GigaChat model is active", () => {
	const { pi, state } = fakePi(["read", OPENAI_IMAGE_TOOL, "bash"]);
	const suppression = { suppressed: false };

	syncImageTools(pi, { provider: "gigachat", id: "GigaChat-2-Max" } as never, suppression);

	assert.deepEqual(state.active, ["read", "bash"]);
	assert.equal(suppression.suppressed, true);
	assert.deepEqual(state.calls, [["read", "bash"]]);
});

test("syncImageTools restores imagegen after switching provider", () => {
	const { pi, state } = fakePi(["read", OPENAI_IMAGE_TOOL, "bash"]);
	const suppression = { suppressed: false };
	syncImageTools(pi, { provider: "gigachat", id: "GigaChat-2-Max" } as never, suppression);

	syncImageTools(pi, { provider: "openai", id: "gpt" } as never, suppression);

	assert.deepEqual(state.active, ["read", "bash", OPENAI_IMAGE_TOOL]);
	assert.equal(suppression.suppressed, false);
	assert.deepEqual(state.calls, [["read", "bash"], ["read", "bash", OPENAI_IMAGE_TOOL]]);
});

test("syncImageTools does nothing without an imagegen tool", () => {
	const { pi, state } = fakePi(["read", "bash"]);

	syncImageTools(pi, { provider: "gigachat", id: "GigaChat-2-Max" } as never, { suppressed: false });
	syncImageTools(pi, { provider: "openai", id: "gpt" } as never, { suppressed: false });

	assert.deepEqual(state.calls, []);
	assert.deepEqual(state.active, ["read", "bash"]);
});

test("syncImageTools does not restore an imagegen that is no longer registered", () => {
	const state = { suppressed: false };
	const { pi, state: fake } = fakePi(["read", OPENAI_IMAGE_TOOL]);
	syncImageTools(pi, { provider: "gigachat", id: "GigaChat-2-Max" } as never, state);
	// The other provider's extension went away, so the tool no longer exists.
	fake.all = ["read"];

	syncImageTools(pi, { provider: "openai", id: "gpt" } as never, state);

	assert.deepEqual(fake.active, ["read"]);
	assert.equal(fake.calls.length, 1);
});

test("registerImageTool registers the tool and both model hooks", () => {
	const { pi, state } = fakePi(["read", OPENAI_IMAGE_TOOL], ["read", OPENAI_IMAGE_TOOL, IMAGE_TOOL]);

	registerImageTool(pi);

	assert.equal(state.tools.length, 1);
	assert.equal(state.tools[0]?.name, IMAGE_TOOL);
	assert.deepEqual([...state.handlers.keys()].sort(), ["model_select", "session_start"]);
});

test("registerImageTool hides imagegen on a GigaChat session start", () => {
	const { pi, state } = fakePi(["read", OPENAI_IMAGE_TOOL]);
	registerImageTool(pi);

	state.handlers.get("session_start")?.(
		{ type: "session_start", reason: "startup" },
		{ model: { provider: "gigachat", id: "GigaChat-2-Max" } },
	);

	assert.deepEqual(state.active, ["read"]);
});

test("registerImageTool never throws when the tool set cannot change", () => {
	const { pi, state } = fakePi(["read", OPENAI_IMAGE_TOOL]);
	(pi as { setActiveTools: unknown }).setActiveTools = () => {
		throw new Error("locked");
	};
	registerImageTool(pi);

	assert.doesNotThrow(() =>
		state.handlers.get("model_select")?.({ type: "model_select" }, { model: { provider: "gigachat", id: "GigaChat-2-Max" } }),
	);
});

test("the tool and the command share the entry-file naming", () => {
	// Both surfaces write through saveImages(), so the prefix is the same; this
	// guards against a renderer that expects a different entry type than the
	// command uses.
	assert.equal(IMAGE_ENTRY_TYPE, "gigachat-image");
});