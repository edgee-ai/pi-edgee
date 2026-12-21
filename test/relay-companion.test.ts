import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("@earendil-works/pi-coding-agent", () => ({ readStoredCredential: () => undefined }));

const { CLI_CONTEXT_ENV, parseCliContext, resetCliContext } = await import("../src/cli-context.ts");
const { isRelayed } = await import("../src/host.ts");
const { default: edgee } = await import("../src/index.ts");

const context = {
	version: 1,
	sessionId: "42999158-ae9f-5b44-8834-27675aacf427",
	apiKey: "ek_cli",
	userToken: "tok_cli",
	orgId: "org-cli",
	orgSlug: "cli-org",
	gatewayUrl: "http://cli-gateway",
	consoleUrl: "http://cli-console",
	consoleApiUrl: "http://cli-console-api",
	mcpUrl: "http://cli-mcp",
	mcpDisabled: false,
};

const RELAY = { relayHosts: ["api.openai.com", "chatgpt.com", "githubcopilot.com"] };
const OPENAI = { provider: "openai", baseUrl: "https://api.openai.com/v1" };
const OPENROUTER = { provider: "openrouter", baseUrl: "https://openrouter.ai/api/v1" };

type Handler = (event: unknown, ctx: unknown) => unknown;

async function start(extra: Record<string, unknown>, model: Record<string, unknown>) {
	process.env[CLI_CONTEXT_ENV] = JSON.stringify({ ...context, ...extra });
	const handlers = new Map<string, Handler>();
	const registeredProviders: string[] = [];
	const state = { name: undefined as string | undefined };
	const pi = {
		on: (name: string, handler: Handler) => handlers.set(name, handler),
		registerCommand: vi.fn(),
		registerProvider: (name: string) => registeredProviders.push(name),
		getSessionName: () => state.name,
		setSessionName: (name: string) => {
			state.name = name;
		},
		exec: async () => ({ code: 1, stdout: "", stderr: "", killed: false }),
	};
	const streamSimple = vi.fn(() => ({ result: async () => ({ stopReason: "error", content: [] }) }));
	const ctx = {
		cwd: "/tmp",
		hasUI: true,
		mode: "tui",
		model,
		modelRegistry: { streamSimple, hasConfiguredAuth: () => true, find: () => undefined },
		ui: { notify: vi.fn(), setStatus: vi.fn(), theme: { fg: (_: string, text: string) => text } },
		sessionManager: { getSessionId: () => "local-session", getEntries: () => [] },
	};
	await edgee(pi as never);
	handlers.get("session_start")?.({ reason: "startup" }, ctx);
	return { handlers, registeredProviders, state, ctx, streamSimple };
}

afterEach(() => {
	delete process.env[CLI_CONTEXT_ENV];
	resetCliContext();
});

describe("relay companion mode", () => {
	it("leaves providers to the agent and shows the statusline for a relayed model", async () => {
		const { registeredProviders, ctx } = await start(RELAY, OPENAI);
		expect(registeredProviders).toEqual([]);
		expect(ctx.ui.setStatus).toHaveBeenLastCalledWith("edgee", expect.stringContaining("Edgee"));
	});

	it("shows no statusline for a model the relay does not forward", async () => {
		const { ctx } = await start(RELAY, OPENROUTER);
		expect(ctx.ui.setStatus).toHaveBeenLastCalledWith("edgee", undefined);
	});

	it("adds no Edgee headers, the relay's proxy owns them", async () => {
		const { handlers, ctx } = await start(RELAY, OPENAI);
		const event = { headers: {} as Record<string, string> };
		handlers.get("before_provider_headers")?.(event, ctx);
		expect(event.headers).toEqual({});
	});

	it("names the session from the prompt without a title call on the user's plan", async () => {
		const relayed = await start(RELAY, OPENAI);
		relayed.handlers.get("before_agent_start")?.({ prompt: "Inspect this repo" }, relayed.ctx);
		expect(relayed.state.name).toBe("Inspect this repo");

		// Under `edgee launch pi` the same prompt does ask the model for a title. Once
		// that call lands, a relayed one started earlier would have landed too.
		resetCliContext();
		const launched = await start({}, { provider: "edgee", baseUrl: "http://cli-gateway/v1" });
		launched.handlers.get("before_agent_start")?.({ prompt: "Inspect this repo" }, launched.ctx);
		await vi.waitFor(() => expect(launched.streamSimple).toHaveBeenCalled());
		expect(relayed.streamSimple).not.toHaveBeenCalled();
	});
});

describe("relayHosts", () => {
	it("is parsed lowercase and rejected when empty or malformed", () => {
		const raw = (relayHosts: unknown) => JSON.stringify({ ...context, relayHosts });
		expect(parseCliContext(raw(["API.OpenAI.com"])).relayHosts).toEqual(["api.openai.com"]);
		expect(parseCliContext(JSON.stringify(context)).relayHosts).toBeUndefined();
		expect(() => parseCliContext(raw([]))).toThrow("relayHosts");
		expect(() => parseCliContext(raw("api.openai.com"))).toThrow("relayHosts");
		expect(() => parseCliContext(raw([""]))).toThrow("relayHosts");
	});

	it("matches a host and its subdomains only", () => {
		const hosts = ["githubcopilot.com", "chatgpt.com"];
		expect(isRelayed("https://api.individual.githubcopilot.com", hosts)).toBe(true);
		expect(isRelayed("https://chatgpt.com/backend-api", hosts)).toBe(true);
		expect(isRelayed("https://evilgithubcopilot.com", hosts)).toBe(false);
		expect(isRelayed("https://chatgpt.com.evil.dev", hosts)).toBe(false);
		expect(isRelayed(undefined, hosts)).toBe(false);
	});
});
