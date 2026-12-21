import { mkdtemp, mkdir, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import type { ExtensionCommandContext } from "@earendil-works/pi-coding-agent";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { registerEdgeeCommand } from "../src/commands.ts";
import { clearSettingsCache, readSettings, writeSettings } from "../src/settings.ts";

const dir = await mkdtemp(join(tmpdir(), "pi-edgee-settings-"));
let agentDir = dir;
vi.mock("@earendil-works/pi-coding-agent", () => ({
	getAgentDir: () => agentDir,
	readStoredCredential: () => ({
		type: "oauth",
		access: "ek_pi",
		refresh: "tok_pi",
		orgId: "org",
		apiKeyId: "pi",
		gatewayUrl: "https://gateway.example",
	}),
	getSettingsListTheme: () => ({}),
	DynamicBorder: vi.fn(),
}));

beforeEach(async () => {
	agentDir = await mkdtemp(join(dir, "agent-"));
	clearSettingsCache();
});

describe("local settings", () => {
	it("defaults to model naming when there is no file", async () => {
		expect(await readSettings()).toEqual({ sessionNaming: "model" });
	});

	it("falls back to defaults on a broken file", async () => {
		await mkdir(join(agentDir, "edgee"), { recursive: true });
		await writeFile(join(agentDir, "edgee", "settings.json"), "{not json");
		expect(await readSettings()).toEqual({ sessionNaming: "model" });
	});

	it("round-trips through disk", async () => {
		await writeSettings({ sessionNaming: "prompt", namingModel: "anthropic/claude-haiku-4-5" });
		clearSettingsCache();
		expect(await readSettings()).toEqual({ sessionNaming: "prompt", namingModel: "anthropic/claude-haiku-4-5" });
	});

	it("ignores unknown values", async () => {
		await mkdir(join(agentDir, "edgee"), { recursive: true });
		await writeFile(join(agentDir, "edgee", "settings.json"), JSON.stringify({ sessionNaming: "llm", namingModel: 3 }));
		expect(await readSettings()).toEqual({ sessionNaming: "model" });
	});
});

describe("/edgee settings", () => {
	afterEach(() => {
		vi.unstubAllGlobals();
	});

	it.each(["rpc", "tui"])("posts only compression in %s when fallback is enabled without a fallbacks list", async (mode) => {
		const compression = { tool_result_trimming: false, tool_surface_reduction: true, output_brevity: false };
		const key = { id: "pi", compression, fallback: true, reroutes: [{ model: "other" }], byok_only: true };
		const fetch = vi
			.fn<typeof globalThis.fetch>()
			.mockResolvedValueOnce(Response.json(key))
			.mockResolvedValueOnce(new Response(null, { status: 204 }));
		vi.stubGlobal("fetch", fetch);

		const registerCommand = vi.fn();
		registerEdgeeCommand({ registerCommand } as never, {} as never, {} as never);
		const choices = ["prompt", "on", "on", "off"];
		const select = async () => choices.shift();
		const custom = async (build: Parameters<ExtensionCommandContext["ui"]["custom"]>[0]) => {
			const { promise, resolve } = Promise.withResolvers<void>();
			const theme = { fg: (_: string, text: string) => text, bold: (text: string) => text };
			const panel = await build({ requestRender: vi.fn() } as never, theme as never, {} as never, () => resolve());
			panel.handleInput!(" "); // Toggle tool result trimming.
			panel.handleInput!("\x1b"); // Close after the save completes.
			return promise;
		};
		await registerCommand.mock.calls[0]![1].handler("settings", {
			mode,
			modelRegistry: { getAvailable: () => [] },
			ui: { select, custom, notify: vi.fn() },
		});

		expect(fetch).toHaveBeenCalledTimes(2);
		const [url, request] = fetch.mock.calls[1]!;
		expect(url).toMatch(/\/v1\/organizations\/org\/api_keys\/pi$/);
		expect(request?.method).toBe("POST");
		expect(JSON.parse(String(request?.body))).toEqual({ compression: { ...compression, tool_result_trimming: true } });
	});
});
