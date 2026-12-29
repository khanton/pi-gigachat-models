/**
 * Tests for the package manifest constraints enforced by pi.
 */

import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";

interface PackageManifest {
	dependencies?: Record<string, string>;
	peerDependencies?: Record<string, string>;
}

const manifest = JSON.parse(
	readFileSync(new URL("../package.json", import.meta.url), "utf8"),
) as PackageManifest;

const HOST_PROVIDED_PACKAGES = [
	"@earendil-works/pi-ai",
	"@earendil-works/pi-agent-core",
	"@earendil-works/pi-coding-agent",
	"@earendil-works/pi-tui",
	"typebox",
];

test("host-provided packages are peer dependencies, not runtime dependencies", () => {
	for (const name of HOST_PROVIDED_PACKAGES) {
		assert.equal(manifest.dependencies?.[name], undefined, `${name} must not be in dependencies`);
	}

	assert.equal(manifest.peerDependencies?.typebox, "*");
	for (const name of [
		"@earendil-works/pi-ai",
		"@earendil-works/pi-coding-agent",
		"@earendil-works/pi-tui",
	]) {
		assert.equal(manifest.peerDependencies?.[name], "*");
	}
});
