import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { keyText } from "@earendil-works/pi-coding-agent";

type RenderTheme = {
	fg(name: string, text: string): string;
	bold(text: string): string;
	getThinkingBorderColor(level: string): (text: string) => string;
};

type RenderSubagentResult = (
	result: {
		content: Array<{ type: "text"; text: string }>;
		isError?: boolean;
		details?: {
			mode: "single" | "parallel" | "chain" | "workflow" | "management";
			context?: "fresh" | "fork" | "mixed";
			results: unknown[];
			workflowGraph?: unknown;
		};
	},
	options: { expanded: boolean },
	theme: RenderTheme,
) => { render(width: number): string[] };

type RenderSubagentSummary = (
	result: {
		content: Array<{ type: "text"; text: string }>;
		details?: { mode: "single" | "parallel" | "chain" | "workflow" | "management"; results: unknown[]; progress?: unknown[]; asyncId?: string; workflowGraph?: unknown };
	},
	options: { isPartial?: boolean },
	theme: RenderTheme,
) => { render(width: number): string[] };

let renderSubagentResult: RenderSubagentResult | undefined;
let renderSubagentSummary: RenderSubagentSummary | undefined;
({ renderSubagentResult, renderSubagentSummary } = await import("../../src/tui/render.ts") as {
	renderSubagentResult?: RenderSubagentResult;
	renderSubagentSummary?: RenderSubagentSummary;
});

const theme = {
	fg: (_name: string, text: string) => text,
	bold: (text: string) => text,
	getThinkingBorderColor: (_level: string) => (text: string) => text,
};
const expandKey = keyText("app.tools.expand");
const expandHint = expandKey ? `Press ${expandKey} for full output` : "Press the expand key for full output";

const emptyUsage = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, cost: 0, turns: 0 };

function nestedChild(id: string, state: "running" | "complete" | "failed" = "running") {
	return {
		id,
		parentRunId: "root",
		parentStepIndex: 0,
		depth: 1,
		path: [{ runId: "root", stepIndex: 0, agent: "owner" }],
		state,
		agent: id,
		lastUpdate: 1_700_000_002_000,
		...(state === "running" ? { currentTool: "bash" } : {}),
	};
}

function firstGrapheme(text: string): string {
	return Array.from(text.trimStart())[0] ?? "";
}

function withTerminalWidth<T>(columns: number, fn: () => T): T {
	const original = process.stdout.columns;
	Object.defineProperty(process.stdout, "columns", {
		value: columns,
		configurable: true,
	});
	try {
		return fn();
	} finally {
		Object.defineProperty(process.stdout, "columns", {
			value: original,
			configurable: true,
		});
	}
}

function withMockedDateNow<T>(now: number, fn: () => T): T {
	const original = Date.now;
	Date.now = () => now;
	try {
		return fn();
	} finally {
		Date.now = original;
	}
}

describe("renderSubagentResult fork indicator", () => {

describe("renderSubagentResult fork indicator", () => {
	it("renders reported foreground progress in the result renderer", () => {
		const progress = {
			index: 0, agent: "reviewer", status: "running", task: "Review source",
			recentTools: [], recentOutput: [], toolCount: 1, tokens: 42, durationMs: 1_000,
			progressText: "Reviewing the parser", progressUpdatedAt: 958_000,
		};
		const rendered = withMockedDateNow(1_000_000, () => renderSubagentResult!({
			content: [{ type: "text", text: "working" }],
			details: {
				mode: "single",
				progress: [progress],
				results: [{ agent: "reviewer", task: "Review source", exitCode: 0, messages: [], usage: emptyUsage, progress }],
			},
		}, { expanded: false }, theme).render(120).join("\n"));
		assert.match(rendered, /progress: Reviewing the parser · updated 42s ago/);
	});

	it("renders result-owned nested children for foreground single, parallel, and chain runs", () => {
		const cases = [
			{
				mode: "single" as const,
				results: [{ agent: "single", task: "run", exitCode: 0, messages: [], usage: emptyUsage, children: [nestedChild("single-child")] }],
			},
			{
				mode: "parallel" as const,
				totalSteps: 2,
				results: [
					{ agent: "parallel-a", task: "run", exitCode: 0, messages: [], usage: emptyUsage, progress: { status: "running", index: 0, agent: "parallel-a", toolCount: 0, tokens: 0, durationMs: 0 }, children: [nestedChild("parallel-child-a")] },
					{ agent: "parallel-b", task: "run", exitCode: 0, messages: [], usage: emptyUsage, progress: { status: "running", index: 1, agent: "parallel-b", toolCount: 0, tokens: 0, durationMs: 0 }, children: [nestedChild("parallel-child-b")] },
				],
			},
			{
				mode: "chain" as const,
				chainAgents: ["chain-a", "chain-b"],
				results: [
					{ agent: "chain-a", task: "run", exitCode: 0, messages: [], usage: emptyUsage, progress: { status: "running", index: 0, agent: "chain-a", toolCount: 0, tokens: 0, durationMs: 0 }, children: [nestedChild("chain-child-a")] },
					{ agent: "chain-b", task: "run", exitCode: 0, messages: [], usage: emptyUsage, progress: { status: "running", index: 1, agent: "chain-b", toolCount: 0, tokens: 0, durationMs: 0 }, children: [nestedChild("chain-child-b")] },
				],
			},
		];

		for (const details of cases) {
			const widget = renderSubagentResult!({ content: [{ type: "text", text: "running" }], details }, { expanded: true }, theme);
			const text = widget.render(160).join("\n");
			for (const result of details.results) {
				assert.match(text, new RegExp(`${result.children[0].id} · running`));
			}
		}
	});

	it("shows [fork] when details are empty but context is fork", () => {
		const widget = renderSubagentResult!({
			content: [{ type: "text", text: "Async: reviewer [abc123]" }],
			details: { mode: "single", context: "fork", results: [] },
		}, { expanded: false }, theme);

		const text = widget.render(120).join("\n");
		assert.match(text, /\[fork\]/);
	});

	it("shows nested foreground children with timestamps on running single results", () => {
		const widget = renderSubagentResult!({
			content: [{ type: "text", text: "running" }],
			details: {
				mode: "single",
				results: [{
					agent: "execute",
					task: "run plan",
					exitCode: 0,
					messages: [],
					usage: emptyUsage,
					progress: { status: "running", index: 0, agent: "execute", toolCount: 1, tokens: 10, durationMs: 1_000, lastActivityAt: 1_700_000_001_000 },
					children: [{
						id: "impl-1",
						parentRunId: "root",
						parentStepIndex: 0,
						depth: 1,
						path: [{ runId: "root", stepIndex: 0, agent: "execute" }],
						state: "running",
						agent: "implement",
						lastUpdate: 1_700_000_002_000,
						currentTool: "bash",
					}],
				}],
			},
		}, { expanded: false }, theme);

		const text = widget.render(120).join("\n");
		assert.match(text, /↳ └─ \[\d{2}:\d{2}:\d{2}\] . implement · running · bash/);
	});

	it("shows [fresh] and [fork] on single-result headers", () => {
		for (const context of ["fresh", "fork"] as const) {
			const widget = renderSubagentResult!({
				content: [{ type: "text", text: "done" }],
				details: {
					mode: "single",
					context,
					results: [{
						agent: "reviewer",
						task: "review",
						context,
						exitCode: 0,
						messages: [],
						usage: emptyUsage,
					}],
				},
			}, { expanded: false }, theme);

			const text = widget.render(120).join("\n");
			assert.match(text, new RegExp(`\\[${context}\\]`));
		}
	});

	it("uses compacted tool-call summaries when messages were stripped", () => {
		const widget = renderSubagentResult!({
			content: [{ type: "text", text: "done" }],
			details: {
				mode: "single",
				results: [{
					agent: "reviewer",
					task: "review",
					exitCode: 0,
					messages: undefined,
					toolCalls: [{
						text: "$ npm test -- --watch...",
						expandedText: "$ npm test -- --watch --runInBand --reporter=dot",
					}],
					usage: emptyUsage,
				}],
			},
		}, { expanded: true }, theme);

		const text = widget.render(120).join("\n");
		assert.match(text, /npm test -- --watch --runInBand --reporter=dot/);
	});

	it("shows the full task in expanded mode", () => {
		const longTask = "Review the auth flow, trace the race condition, and document the precise failing tool sequence at the end.";
		const collapsed = withTerminalWidth(40, () => renderSubagentResult!({
			content: [{ type: "text", text: "done" }],
			details: {
				mode: "single",
				results: [{
					agent: "reviewer",
					task: longTask,
					exitCode: 0,
					messages: [],
					usage: emptyUsage,
				}],
			},
		}, { expanded: false }, theme).render(40).join("\n"));

		const expanded = withTerminalWidth(40, () => renderSubagentResult!({
			content: [{ type: "text", text: "done" }],
			details: {
				mode: "single",
				results: [{
					agent: "reviewer",
					task: longTask,
					exitCode: 0,
					messages: [],
					usage: emptyUsage,
				}],
			},
		}, { expanded: true }, theme).render(40).join("\n"));

		const unwrap = (text: string) => text.replace(/\s+/g, "");
		assert.doesNotMatch(unwrap(collapsed), /precisefailingtoolsequenceattheend\./);
		assert.match(unwrap(expanded), /precisefailingtoolsequenceattheend\./);
	});

	it("keeps terminal results terminal in inline summaries with stale progress", () => {
		const progress = {
			index: 0,
			agent: "reviewer",
			status: "running",
			task: "review",
			recentTools: [],
			recentOutput: [],
			toolCount: 1,
			tokens: 42,
			durationMs: 1_000,
		};
		const cases = [
			{ name: "detached", state: "paused", flag: { detached: true } },
			{ name: "stopped", state: "stopped", flag: { stopped: true } },
			{ name: "interrupted", state: "paused", flag: { interrupted: true } },
		] as const;

		for (const testCase of cases) {
			const summary = renderSubagentSummary!({
				content: [{ type: "text", text: testCase.name }],
				details: {
					mode: "single",
					asyncId: "async-review",
					progress: [progress],
					results: [{
						agent: "reviewer",
						task: "review",
						exitCode: 0,
						messages: [],
						usage: emptyUsage,
						progress,
						...testCase.flag,
					}],
				},
			}, {}, theme).render(120).join("\n");

			assert.match(summary, new RegExp(`· ${testCase.state}$`), testCase.name);
			assert.doesNotMatch(summary, /running/, testCase.name);
		}
	});

	it("keeps aggregate inline summaries running when another child is terminal", () => {
		const progress = (index: number, agent: string) => ({
			index,
			agent,
			status: "running" as const,
			task: "review",
			recentTools: [],
			recentOutput: [],
			toolCount: 1,
			tokens: 42,
			durationMs: 1_000,
		});
		const stoppedProgress = progress(0, "stopped-reviewer");
		const runningProgress = progress(1, "running-reviewer");
		const summary = renderSubagentSummary!({
			content: [{ type: "text", text: "mixed" }],
			details: {
				mode: "parallel",
				asyncId: "async-review",
				progress: [stoppedProgress, runningProgress],
				results: [
					{ agent: "stopped-reviewer", task: "review", exitCode: 1, messages: [], usage: emptyUsage, stopped: true, progress: stoppedProgress },
					{ agent: "running-reviewer", task: "review", exitCode: 0, messages: [], usage: emptyUsage, progress: runningProgress },
				],
			},
		}, {}, theme).render(120).join("\n");

		assert.match(summary, /· running$/);
	});

	it("keeps all-terminal async aggregate inline summaries terminal", () => {
		const progress = (index: number, agent: string) => ({
			index,
			agent,
			status: "running" as const,
			task: "review",
			recentTools: [],
			recentOutput: [],
			toolCount: 1,
			tokens: 42,
			durationMs: 1_000,
		});
		const stoppedProgress = progress(0, "stopped-reviewer");
		const pausedProgress = progress(1, "paused-reviewer");
		const detachedProgress = progress(2, "detached-reviewer");
		const summary = renderSubagentSummary!({
			content: [{ type: "text", text: "all terminal" }],
			details: {
				mode: "parallel",
				asyncId: "async-review",
				progress: [stoppedProgress, pausedProgress, detachedProgress],
				results: [
					{ agent: "stopped-reviewer", task: "review", exitCode: 1, messages: [], usage: emptyUsage, stopped: true, progress: stoppedProgress },
					{ agent: "paused-reviewer", task: "review", exitCode: 1, messages: [], usage: emptyUsage, interrupted: true, progress: pausedProgress },
					{ agent: "detached-reviewer", task: "review", exitCode: 0, messages: [], usage: emptyUsage, detached: true, progress: detachedProgress },
				],
			},
		}, {}, theme).render(120).join("\n");

		assert.match(summary, /· stopped$/);
		assert.doesNotMatch(summary, /running/);
	});

	it("keeps all-completed async aggregate inline summaries terminal", () => {
		for (const mode of ["parallel", "chain"] as const) {
			const progress = ["writer", "reviewer"].map((agent, index) => ({
				index,
				agent,
				status: "completed" as const,
				task: "review",
				recentTools: [],
				recentOutput: [],
				toolCount: 1,
				tokens: 42,
				durationMs: 1_000,
			}));
			const summary = renderSubagentSummary!({
				content: [{ type: "text", text: "done" }],
				details: {
					mode,
					asyncId: `async-${mode}`,
					progress,
					results: progress.map((entry) => ({ agent: entry.agent, task: "review", exitCode: 0, messages: [], usage: emptyUsage, progress: entry })),
				},
			}, {}, theme).render(120).join("\n");

			assert.match(summary, /· completed$/, mode);
			assert.doesNotMatch(summary, /running/, mode);
		}
	});

	it("keeps all-failed async aggregate inline summaries terminal", () => {
		for (const mode of ["parallel", "chain"] as const) {
			const progress = ["writer", "reviewer"].map((agent, index) => ({
				index,
				agent,
				status: "failed" as const,
				task: "review",
				recentTools: [],
				recentOutput: [],
				toolCount: 1,
				tokens: 42,
				durationMs: 1_000,
			}));
			const summary = renderSubagentSummary!({
				content: [{ type: "text", text: "failed" }],
				details: {
					mode,
					asyncId: `async-${mode}`,
					progress,
					results: progress.map((entry) => ({ agent: entry.agent, task: "review", exitCode: 1, error: "boom", messages: [], usage: emptyUsage, progress: entry })),
				},
			}, {}, theme).render(120).join("\n");

			assert.match(summary, /· failed$/, mode);
			assert.doesNotMatch(summary, /running/, mode);
		}
	});

	it("keeps mixed workflow host diagnostics visible once while deduplicating child errors", () => {
		const hostError = "CI command failed: executable not found";
		const childError = "Child review failed";
		for (const childFailed of [false, true]) {
			const result = {
				content: [{ type: "text" as const, text: "workflow failed" }],
				isError: true,
				details: {
					mode: "workflow" as const,
					results: [{
						agent: "reviewer",
						task: "Review changes",
						exitCode: childFailed ? 1 : 0,
						error: childFailed ? childError : undefined,
						finalOutput: childFailed ? "" : "Review complete",
						messages: [],
						usage: emptyUsage,
					}],
					workflow: {
						value: "workflow finished",
						trace: [],
						emits: [],
						console: [],
						receipt: {
							hostSteps: [{
								version: 1, kind: "host-step", monitorKind: "command",
								id: "ci", label: "CI", state: "error", detail: hostError,
								exitCode: 127, updatedAt: 1,
							}],
						},
					},
				},
			};
			for (const expanded of childFailed ? [true] : [false, true]) {
				const text = withTerminalWidth(220, () => renderSubagentResult!(result, { expanded }, theme).render(220).join("\n"));
				assert.equal(text.split(hostError).length - 1, 1, text);
				if (expanded) assert.equal(text.split(childError).length - 1, childFailed ? 1 : 0, text);
			}
		}
	});

	it("strips repeated agent prefixes in expanded running multi-result rows", () => {
		const sessionName = "reviewer: Review the diff";
		const widget = renderSubagentResult!({
			content: [{ type: "text", text: "(running...)" }],
			details: {
				mode: "parallel",
				totalSteps: 1,
				results: [{
					agent: "reviewer",
					sessionName,
					task: "Review the diff",
					exitCode: 0,
					messages: [],
					usage: emptyUsage,
					progress: { index: 0, agent: "reviewer", sessionName, status: "running", task: "Review the diff", recentTools: [], recentOutput: [], toolCount: 0, tokens: 0, durationMs: 0 },
				}],
			},
		}, { expanded: true }, theme);

		const text = widget.render(160).join("\n");
		assert.match(text, /Review the diff[^\n]* · running/);
		assert.doesNotMatch(text, /reviewer:\s+Review the diff/);
	});

	it("keeps running compact result output stable at the same render clock when progress is unchanged", () => {
		const result = {
			content: [{ type: "text" as const, text: "(running...)" }],
			details: {
				mode: "single" as const,
				results: [{
					agent: "reviewer",
					task: "review",
					exitCode: 0,
					messages: [],
					usage: emptyUsage,
					progress: {
						index: 0,
						agent: "reviewer",
						status: "running" as const,
						task: "review",
						lastActivityAt: 2_000,
						currentTool: "read",
						currentToolArgs: "package.json",
						currentToolStartedAt: 1_000,
						recentTools: [],
						recentOutput: [],
						toolCount: 1,
						tokens: 42,
						durationMs: 3_000,
					},
				}],
			},
		};
		const [first, second] = withMockedDateNow(0, () => [
			renderSubagentResult!(result, { expanded: false }, theme).render(120),
			renderSubagentResult!(result, { expanded: false }, theme).render(120),
		]);

		assert.deepEqual(second, first);
	});

	it("advances running compact result glyphs when progress changes", () => {
		const renderGlyph = (toolCount: number) => firstGrapheme(renderSubagentResult!({
			content: [{ type: "text", text: "(running...)" }],
			details: {
				mode: "single",
				results: [{
					agent: "reviewer",
					task: "review",
					exitCode: 0,
					messages: [],
					usage: emptyUsage,
					progress: {
						index: 0,
						agent: "reviewer",
						status: "running",
						task: "review",
						recentTools: [],
						recentOutput: [],
						toolCount,
						tokens: 0,
						durationMs: 0,
					},
				}],
			},
		}, { expanded: false }, theme).render(120)[0] ?? "");

		assert.notEqual(renderGlyph(1), renderGlyph(2));
	});

	it("keeps empty-output warnings visible in compact multi-result rendering", () => {
		const widget = renderSubagentResult!({
			content: [{ type: "text", text: "done" }],
			details: {
				mode: "chain",
				chainAgents: ["worker"],
				results: [{
					agent: "worker",
					task: "check without output target",
					exitCode: 0,
					messages: [],
					usage: emptyUsage,
				}],
			},
		}, { expanded: false }, theme);

		const text = widget.render(120).join("\n");
		assert.match(text, /⎿  Done \(no text output\)/);
		assert.doesNotMatch(text, /0ms/);
	});

	it("keeps pending placeholder steps pending in compact rendering", () => {
		const widget = renderSubagentResult!({
			content: [{ type: "text", text: "running" }],
			details: {
				mode: "chain",
				chainAgents: ["a", "b"],
				totalSteps: 2,
				currentStepIndex: 0,
				results: [{
					agent: "a",
					task: "first",
					exitCode: 0,
					messages: [],
					usage: emptyUsage,
					progress: { index: 0, agent: "a", status: "running", task: "first", recentTools: [], recentOutput: [], toolCount: 0, tokens: 0, durationMs: 0 },
				}, {
					agent: "b",
					task: "second",
					exitCode: 0,
					messages: [],
					usage: emptyUsage,
					progress: { index: 1, agent: "b", status: "pending", task: "second", recentTools: [], recentOutput: [], toolCount: 0, tokens: 0, durationMs: 0 },
				}],
			},
		}, { expanded: false }, theme);

		const lines = widget.render(120);
		const pendingIndex = lines.findIndex((line) => /Step 2\/2: second/.test(line));
		assert.notEqual(pendingIndex, -1);
		assert.match(lines[pendingIndex]!, /◦ Step 2\/2: second · pending/);
		assert.doesNotMatch(lines[pendingIndex]!, /0ms/);
		assert.doesNotMatch(lines[pendingIndex + 1] ?? "", /Done \(no text output\)/);
	});

	it("shows mixed done/running counters for top-level parallel mode", () => {
		const widget = renderSubagentResult!({
			content: [{ type: "text", text: "(running...)" }],
			details: {
				mode: "parallel",
				totalSteps: 3,
				results: [{
					agent: "scout",
					task: "first",
					exitCode: 0,
					messages: [],
					usage: emptyUsage,
					progress: { index: 0, agent: "scout", status: "completed", task: "first", recentTools: [], recentOutput: [], toolCount: 1, tokens: 0, durationMs: 10 },
				}, {
					agent: "reviewer",
					task: "second",
					exitCode: 0,
					messages: [],
					usage: emptyUsage,
					progress: { index: 1, agent: "reviewer", status: "running", task: "second", recentTools: [], recentOutput: [], toolCount: 1, tokens: 0, durationMs: 10 },
				}],
				progress: [{ index: 0, agent: "scout", status: "completed", task: "first", recentTools: [], recentOutput: [], toolCount: 1, tokens: 0, durationMs: 10 }, { index: 1, agent: "reviewer", status: "running", task: "second", recentTools: [], recentOutput: [], toolCount: 1, tokens: 0, durationMs: 10 }],
			},
		}, { expanded: false }, theme);

		const text = widget.render(120).join("\n");
		assert.match(text, /parallel · 1 agent running · 1\/3 done/);
	});

	it("keeps duplicate unlabeled foreground agents distinguishable", () => {
		const result = {
			content: [{ type: "text" as const, text: "done" }],
			details: {
				mode: "parallel" as const,
				totalSteps: 2,
				results: [
					{ agent: "reviewer", task: "Inspect the same files", exitCode: 0, messages: [], usage: emptyUsage },
					{ agent: "reviewer", task: "Inspect the same files", exitCode: 0, messages: [], usage: emptyUsage },
				],
			},
		};

		for (const expanded of [false, true]) {
			const text = renderSubagentResult!(result, { expanded }, theme).render(180).join("\n");
			const rows = text.split("\n").filter((line) => /Inspect the same files/.test(line) && !/task:/.test(line));
			assert.equal(rows.length, 2);
			assert.notEqual(rows[0], rows[1], "duplicate unlabeled rows need stable disambiguators");
			for (const row of rows) {
				assert.equal(row.match(/Inspect the same files/g)?.length, 1, "duplicate rows should render the candidate only once");
			}
		}
	});

	it("keeps final-result failure and output evidence on dedicated lines", () => {
		const result = {
			content: [{ type: "text" as const, text: "failed" }],
			details: {
				mode: "parallel" as const,
				totalSteps: 1,
				results: [{
					agent: "reviewer",
					sessionName: "reviewer: Review the current docs",
					task: "[Write to: /tmp/review.md] Review the current docs",
					exitCode: 1,
					error: "Review failed after checking the current docs",
					messages: [],
					usage: emptyUsage,
					artifactPaths: { outputPath: "/tmp/review-artifact.md" },
					children: [nestedChild("failed-child", "failed")],
				}],
			},
		};

		for (const expanded of [false, true]) {
			const lines = renderSubagentResult!(result, { expanded }, theme).render(180);
			const text = lines.join("\n");
			assert.ok(lines.some((line) => /^\s+output: \/tmp\/review\.md$/.test(line)), "output evidence should be its own line");
			assert.ok(lines.some((line) => new RegExp(`^\\s+${expanded ? "artifacts" : "output"}: \/tmp\/review-artifact\\.md$`).test(line)), "artifact evidence should be its own line");
			if (expanded) assert.match(text, /failed-child · failed/, "nested failure evidence should remain visible");
			assert.ok(lines.some((line) => /(?:Error|error): Review failed after checking the current docs/.test(line)), expanded ? "expanded result should keep failure evidence" : "compact result should keep failure evidence");
			assert.doesNotMatch(text, /Agent 1\/1: reviewer.*(?:Error|error):/);
		}
	});

});
});
