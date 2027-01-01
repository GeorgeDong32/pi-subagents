import assert from "node:assert/strict";
import { describe, it } from "node:test";

interface RegisteredSlashCommand { handler(args: string, ctx: unknown): Promise<void> }

interface EventBus {
	on(event: string, handler: (data: unknown) => void): () => void;
}

const { registerSlashCommands } = await import("../../src/slash/slash-commands.ts") as {
	registerSlashCommands: (pi: Record<string, unknown>, state: Record<string, unknown>, options?: Record<string, unknown>) => { dispose(): void };
};

function createEventBus(): EventBus {
	const handlers = new Map<string, Array<(data: unknown) => void>>();
	return {
		on(event, handler) {
			const existing = handlers.get(event) ?? [];
			existing.push(handler);
			handlers.set(event, existing);
			return () => {
				handlers.set(event, (handlers.get(event) ?? []).filter((entry) => entry !== handler));
			};
		},
	};
}

function createPi(cwd: string) {
	const commands = new Map<string, RegisteredSlashCommand>();
	const pi = {
		events: createEventBus(),
		on() {},
		registerCommand(name: string, spec: RegisteredSlashCommand) { commands.set(name, spec); },
		registerShortcut() {},
		registerMessageRenderer() {},
		registerEntryRenderer() {},
		appendEntry() {},
		getThinkingLevel() { return "medium" as const; },
		sendMessage() {},
	};
	const state = {
		baseCwd: cwd,
		currentSessionId: null,
		asyncJobs: new Map(),
		foregroundRuns: new Map(),
		foregroundControls: new Map(),
		lastForegroundControlId: null,
		cleanupTimers: new Map(),
		lastUiContext: null,
		poller: null,
		completionSeen: new Map(),
		watcher: null,
		watcherRestartTimer: null,
		resultFileCoalescer: { schedule: () => false, clear: () => {} },
	};
	return { pi, commands, state };
}

describe("slash commands smoke", () => {
	it("registers the surface-tuning whitelist and disposes cleanly", () => {
		const { pi, commands, state } = createPi("/tmp");
		const runtime = registerSlashCommands(pi as never, state as never);
		for (const name of ["run", "subagents-stop", "subagents-steer", "subagents-detach", "subagent-cost"]) {
			assert.ok(commands.has(name), `${name} is registered`);
			assert.equal(typeof commands.get(name)!.handler, "function");
		}
		assert.equal(commands.has("subagents"), false, "suppressed family entries stay suppressed");
		runtime.dispose();
	});

	it("keeps workflow script routing on /run", () => {
		const { pi, commands, state } = createPi("/tmp");
		const runtime = registerSlashCommands(pi as never, state as never);
		assert.ok(commands.get("run"));
		runtime.dispose();
		const second = createPi("/tmp");
		const secondRuntime = registerSlashCommands(second.pi as never, second.state as never, { workflowScriptsDisabled: true });
		assert.ok(second.commands.get("run"), "/run stays registered with workflow scripts disabled");
		secondRuntime.dispose();
	});
});
