/**
 * Manual debug harness for GigaChat image generation, hitting the live API.
 *
 *   node scripts/debug-image.ts "медведь на велосипеде"
 *
 * Reads the `gigachat` entry from ~/.pi/agent/auth.json (or GIGACHAT_* env),
 * exchanges the Authorization key for an access token, runs the provider's
 * `generateImages()` and writes every produced image to /tmp.
 *
 * Provider path only: the wire details (chat model that runs `image_generate`,
 * v2 response shape) are what is being debugged.
 */

import { readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

import { getAccessToken } from "../src/auth.ts";
import { CREDENTIAL_SCOPE_KEY, DEFAULT_AUTH_URL, DEFAULT_BASE_URL, ENV, isGigaChatScope } from "../src/constants.ts";
import { generateImages, gigachatImageModel, imageWireModelId } from "../src/imagegen.ts";

const prompt = process.argv.slice(2).join(" ") || "A brown bear riding a red bicycle, watercolor";
const baseUrl = process.env[ENV.baseUrl] ?? DEFAULT_BASE_URL;

interface StoredCredential {
	key?: string;
	env?: Record<string, string>;
}

function storedCredential(): StoredCredential | undefined {
	try {
		const raw = JSON.parse(readFileSync(join(homedir(), ".pi", "agent", "auth.json"), "utf8")) as Record<string, StoredCredential>;
		return raw.gigachat;
	} catch {
		return undefined;
	}
}

const stored = storedCredential();
const authorizationKey = process.env[ENV.credentials] ?? process.env[ENV.authorizationKey] ?? stored?.key ?? "";
const scopeRaw = process.env[ENV.scope] ?? stored?.env?.[CREDENTIAL_SCOPE_KEY];
const scope = isGigaChatScope(scopeRaw) ? scopeRaw : undefined;
const readyToken = process.env[ENV.accessToken];

if (!authorizationKey && !readyToken) {
	console.error("No GigaChat credential found: run /login gigachat or set GIGACHAT_CREDENTIALS.");
	process.exit(1);
}

const token = readyToken
	? { accessToken: readyToken, expiresAt: Date.now() + 60_000 }
	: await getAccessToken({
		authorizationKey,
		...(scope ? { scope } : {}),
		authUrl: process.env[ENV.authUrl] ?? DEFAULT_AUTH_URL,
		signal: AbortSignal.timeout(30_000),
	});

console.log(`token: ${token.accessToken.slice(0, 8)}… expires ${new Date(token.expiresAt).toISOString()}`);
console.log(`scope: ${scope ?? "(default)"}  baseUrl: ${baseUrl}  wire model: ${imageWireModelId()}`);
console.log(`prompt: ${prompt}`);

const model = gigachatImageModel(baseUrl);
const started = Date.now();
const result = await generateImages(model, { input: [{ type: "text", text: prompt }] }, { apiKey: token.accessToken });

console.log(`\nstopReason: ${result.stopReason}  in ${Date.now() - started} ms`);
if (result.errorMessage) console.log(`errorMessage: ${result.errorMessage}`);
if (result.usage) console.log(`usage: ${JSON.stringify(result.usage)}`);

for (const [index, block] of result.output.entries()) {
	if (block.type !== "image") continue;
	const extension = block.mimeType.split("/")[1] ?? "png";
	const path = `/tmp/gigachat-image-${index}.${extension}`;
	writeFileSync(path, Buffer.from(block.data, "base64"));
	console.log(`saved ${path} (${block.mimeType}, ${Math.round(block.data.length * 0.75)} bytes)`);
}

process.exit(result.stopReason === "stop" ? 0 : 1);
