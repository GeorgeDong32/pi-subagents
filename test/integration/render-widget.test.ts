import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { visibleWidth } from "@earendil-works/pi-tui";
import { extractToolArgsPreview } from "../../src/shared/utils.ts";

const { buildWidgetLines, clearLegacyResultAnimationTimer, compactTaskText, projectAsyncLane, renderWidget, widgetRenderKey } = await import("../../src/tui/render.ts") as {
	buildWidgetLines: (jobs: Array<Record<string, unknown>>, theme: { fg(name: string, text: string): string; bold(text: string): string; getThinkingBorderColor(level: string): (text: string) => string }, width?: number, expanded?: boolean, frame?: number, sessionCwd?: string) => string[];
	clearLegacyResultAnimationTimer: (context: { state: { subagentResultAnimationTimer?: ReturnType<typeof setInterval> } }) => void;
	compactTaskText: (task: string | undefined, label?: string) => string | undefined;
	projectAsyncLane: (job: Record<string, unknown>, selectedStep?: Record<string, unknown>, sessionCwd?: string) => { label?: string; role: string; phase?: string; state: string; gate?: string; next?: string; output?: string; workspace?: string; workspaceIsSessionDir?: true; ref: string; chips: string[] } | undefined;
	renderWidget: (ctx: Record<string, unknown>, jobs: Array<Record<string, unknown>>, initiallyCollapsed?: boolean, layout?: string, fleetCommand?: boolean) => void;
	widgetRenderKey: (job: Record<string, unknown>, expanded?: boolean) => string;
};

const theme = {
	fg: (_name: string, text: string) => text,
	bold: (text: string) => text,
	getThinkingBorderColor: (_level: string) => (text: string) => text,
};

const runningGlyphPattern = "[⠋⠙⠹⠸⠼⠴⠦⠧⠇⠏●]";
const malformedSurrogate = /[\ud800-\udbff](?![\udc00-\udfff])|(?<![\ud800-\udbff])[\udc00-\udfff]/u;

function escapeRegExp(value: string): string {
	return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function outputPathPattern(posixPath: string): RegExp {
	return new RegExp(`output: ${posixPath.split("/").map(escapeRegExp).join("[\\\\/]")}`);
}

function firstGrapheme(text: string): string {
	return Array.from(text.trimStart())[0] ?? "";
}

function firstRunningGlyph(text: string): string {
	return text.match(/[⠋⠙⠹⠸⠼⠴⠦⠧⠇⠏●]/)?.[0] ?? "";
}

function createUiContext() {
	const widgets: unknown[] = [];
	let renderRequests = 0;
	const ctx = {
		hasUI: true,
		ui: {
			theme,
			setWidget: (_key: string, value: unknown) => {
				widgets.push(value);
			},
			requestRender: () => {
				renderRequests += 1;
			},
		},
	};
	return {
		ctx,
		widgets,
		get renderRequests() {
			return renderRequests;
		},
	};
}

function renderWidgetLines(widget: unknown, width = 180): string[] {
	return (widget as (_tui: { requestRender(): void }, widgetTheme: typeof theme) => { render(width: number): string[] })({ requestRender() {} }, theme).render(width);
}

function restoreDescriptor(target: object, key: string, descriptor: PropertyDescriptor | undefined): void {
	if (descriptor) {
		Object.defineProperty(target, key, descriptor);
		return;
	}
	Reflect.deleteProperty(target, key);
}

function withStdoutSize<T>(rows: number, columns: number, fn: () => T): T {
	const stdout = process.stdout as NodeJS.WriteStream & { rows?: number; columns?: number };
	const rowsDescriptor = Object.getOwnPropertyDescriptor(stdout, "rows");
	const columnsDescriptor = Object.getOwnPropertyDescriptor(stdout, "columns");
	Object.defineProperty(stdout, "rows", { configurable: true, value: rows });
	Object.defineProperty(stdout, "columns", { configurable: true, value: columns });
	try {
		return fn();
	} finally {
		restoreDescriptor(stdout, "rows", rowsDescriptor);
		restoreDescriptor(stdout, "columns", columnsDescriptor);
	}
}

function resetWidgetLayout(): void {
	renderWidget(createUiContext().ctx as never, []);
}

describe("subagent async widget rendering", () => {

describe("subagent async widget rendering", () => {
	it("nests two same-agent workflow children once and collapses the group adaptively", () => {
		const children = ["t7", "t9"].map((key) => ({
			asyncId: `child-${key}`, asyncDir: `/tmp/${key}`, parentWorkflowRunId: "parent", workflowKey: key,
			mode: "single", agents: ["chorus-worker"], status: "running", startedAt: 1_000, updatedAt: 1_083,
		}));
		const parent = { asyncId: "parent", asyncDir: "/tmp/parent", mode: "workflow", status: "running", startedAt: 1_000, updatedAt: 1_083,
			steps: children.map((child, index) => ({ index, workflowKey: child.workflowKey, runId: child.asyncId, agent: "chorus-worker", status: "running" })) };
		for (const expanded of [false, true]) {
			const lines = buildWidgetLines([children[0]!, parent, children[1]!], theme, 180, expanded);
			const text = lines.join("\n");
			for (const key of ["t7", "t9"]) {
				assert.equal(text.match(new RegExp(`[├└]─ ${key} `, "g"))?.length, 1, text);
				assert.match(text, new RegExp(`  [├└]─ ${key} .*chorus-worker`));
				assert.doesNotMatch(text, new RegExp(`${runningGlyphPattern} ${key} · chorus-worker`), "no mirrored lane row");
			}
			assert.doesNotMatch(text, new RegExp(`[├└]─ ${runningGlyphPattern} chorus-worker`), "children must not also be sibling cards");
			assert.ok(lines.every((line) => visibleWidth(line) <= 180));
		}
		assert.equal(buildWidgetLines(children, theme, 180).join("\n").match(new RegExp(`[├└]─ ${runningGlyphPattern} chorus-worker`, "g"))?.length, 2, "orphans stay visible");
		for (const rows of [12, 30, 80]) withStdoutSize(rows, 100, () => {
			resetWidgetLayout();
			const { ctx, widgets } = createUiContext();
			renderWidget(ctx, [parent, ...children]);
			const lines = renderWidgetLines(widgets[0], 100);
			const text = lines.join("\n");
			for (const key of ["t7", "t9"]) {
				const count = text.match(new RegExp(`[├└]─ ${key} `, "g"))?.length ?? 0;
				assert.ok(count <= 1, text);
				if (rows === 80) assert.equal(count, 1, "roomy adaptive layout keeps both child rows");
			}
			assert.ok(lines.every((line) => visibleWidth(line) <= 100));
			assert.ok(lines.length <= 14);
			resetWidgetLayout();
		});
	});

	it("refreshes widget render keys when loaded workspace changes", () => {
		const base = {
			asyncId: "render-key-workspace-run",
			asyncDir: "/tmp/render-key-workspace-run",
			status: "running",
			mode: "single",
			agents: ["worker"],
			workflowKey: "render-key-workflow",
		};
		assert.notEqual(
			widgetRenderKey({ ...base, cwd: "/tmp/workspace-one" }),
			widgetRenderKey({ ...base, cwd: "/tmp/workspace-two" }),
		);
	});

	it("renders a workflow failure detail once in expanded checklist output", () => {
		const detail = "review failed with one canonical diagnostic";
		const text = buildWidgetLines([{
			asyncId: "workflow-error-dedup",
			asyncDir: "/tmp/workflow-error-dedup",
			status: "failed",
			mode: "workflow",
			steps: [{ index: 0, workflowKey: "review", agent: "reviewer", status: "failed", error: detail }],
		}], theme, 180, true).join("\n");

		assert.equal(text.match(new RegExp(detail, "g"))?.length, 1, text);
	});

	it("keeps lane state and next-action signals distinct for terminal and attention states", () => {
		const states = [
			{ status: "complete", expectedState: "complete", expectedNext: "inspect output" },
			{ status: "failed", expectedState: "failed", expectedNext: "inspect failure" },
			{ status: "paused", expectedState: "paused", expectedNext: "inspect paused state" },
			{ status: "stopped", expectedState: "stopped", expectedNext: "inspect stopped state" },
		] as const;
		for (const [index, candidate] of states.entries()) {
			const lane = projectAsyncLane({
				asyncId: `state-${index}`,
				asyncDir: `/tmp/state-${index}`,
				status: candidate.status,
				mode: "single",
				agents: ["worker"],
				workflowKey: "stateful",
				description: "stateful work item",
				steps: [{ agent: "worker", status: candidate.status, outputName: "result.md" }],
			});
			assert.equal(lane?.state, candidate.expectedState);
			assert.equal(lane?.next, candidate.expectedNext);
		}
		const attention = projectAsyncLane({
			asyncId: "attention",
			asyncDir: "/tmp/attention",
			status: "running",
			mode: "single",
			agents: ["reviewer"],
			steps: [{ agent: "reviewer", status: "running", label: "Review", activityState: "needs_attention" }],
		});
		assert.equal(attention?.next, "inspect attention");
		assert.deepEqual(attention?.chips, ["attention"]);
	});

	it("returns one physical terminal line per widget line for tool previews", () => {
		const preview = extractToolArgsPreview({ command: "first\r\n\t\x1b[31msecond\x1b[0m" });
		const lines = buildWidgetLines([{
			asyncId: "run-1",
			asyncDir: "/tmp/run",
			status: "running",
			mode: "parallel",
			agents: ["worker"],
			activeParallelGroup: true,
			runningSteps: 1,
			completedSteps: 0,
			stepsTotal: 1,
			steps: [{
				index: 0,
				agent: "worker",
				status: "running",
				currentTool: "bash",
				currentToolArgs: preview,
				recentTools: [{ tool: "bash", args: preview, endMs: 1 }],
			}],
		}], theme, 120, true);

		assert.match(lines.join("\n"), /first second/);
		for (const line of lines) assert.doesNotMatch(line, /[\r\n]/);
	});

	it("does not split surrogate pairs when widget rows shorten previews again", () => {
		const preview = `a${"😀".repeat(30)}`;
		const lines = buildWidgetLines([{
			asyncId: "run-1",
			asyncDir: "/tmp/run",
			status: "running",
			mode: "parallel",
			agents: ["worker"],
			activeParallelGroup: true,
			runningSteps: 1,
			completedSteps: 0,
			stepsTotal: 1,
			steps: [{
				index: 0,
				agent: "worker",
				status: "running",
				currentTool: "bash",
				currentToolArgs: preview,
				recentTools: [{ tool: "bash", args: preview, endMs: 1 }],
			}],
		}], theme, 60, true);

		for (const line of lines) assert.doesNotMatch(line, malformedSurrogate);
	});

	it("collapses repeated async parallel agent names", () => {
		const lines = buildWidgetLines([
			{ asyncId: "run-1", asyncDir: "/tmp/1", status: "running", mode: "parallel", agents: ["reviewer", "reviewer", "reviewer"], activeParallelGroup: true, runningSteps: 3, completedSteps: 0, stepsTotal: 3 },
		], theme, 120);

		const text = lines.join("\n");
		assert.match(text, /parallel · 3 agents running/);
		assert.doesNotMatch(text, /parallel · reviewer ×3/);
		assert.doesNotMatch(text, /reviewer → reviewer → reviewer/);
	});

	it("uses a bounded string-array snapshot widget in RPC mode", () => {
		const ui = createUiContext();
		(ui.ctx as { mode?: string }).mode = "rpc";
		renderWidget(ui.ctx as never, [{
			asyncId: "run-rpc",
			asyncDir: "/tmp/private-run-rpc",
			cwd: "/repo/private",
			status: "running",
			mode: "single",
			agents: ["worker"],
			currentTool: "bash",
			steps: [{ agent: "worker", status: "running", currentToolArgs: "private args" }],
		}]);

		const widget = ui.widgets.at(-1);
		assert.ok(Array.isArray(widget), "RPC mode should install a string-array widget payload");
		const [line] = widget as string[];
		assert.ok(line?.startsWith("PI_SUBAGENT_ASYNC_JSON:"));
		const snapshot = JSON.parse(line.slice("PI_SUBAGENT_ASYNC_JSON:".length));
		assert.equal(snapshot.kind, "pi-subagents.async-status-snapshot");
		assert.equal(snapshot.version, 1);
		assert.equal(snapshot.runs[0].id, "run-rpc");
		assert.equal(JSON.stringify(snapshot).includes("/tmp/private-run-rpc"), false);
		assert.equal(JSON.stringify(snapshot).includes("private args"), false);
	});

	it("honors the component render width instead of the terminal width", () => {
		resetWidgetLayout();
		withStdoutSize(50, 120, () => {
			const ui = createUiContext();
			renderWidget(ui.ctx as never, [{
				asyncId: "run-narrow",
				asyncDir: "/tmp/pi-subagents-uid-1000/async-subagent-runs/call_with_a_long_identifier",
				status: "running",
				mode: "parallel",
				agents: ["correctness", "tests-maintainability"],
				activeParallelGroup: true,
				runningSteps: 2,
				completedSteps: 0,
				stepsTotal: 2,
				steps: [
					{ index: 0, agent: "correctness", status: "running" },
					{ index: 1, agent: "tests-maintainability", status: "running" },
				],
			}]);

			const widget = ui.widgets.at(-1);
			for (const width of [0, 1, 2, 3, 74]) {
				const lines = renderWidgetLines(widget, width);
				assert.ok(lines.length > 0);
				for (const line of lines) {
					assert.ok(visibleWidth(line) <= width, `widget line exceeds render width: ${visibleWidth(line)} > ${width}`);
				}
			}
		});
		resetWidgetLayout();
	});

	it("counts unloaded workflow children and step-less parallel runs like FleetView in the progressive header", () => {
		resetWidgetLayout();
		// FleetView counts only loaded workflow children, and synthesizes steps from `agents` for step-less runs.
		const solo = { asyncId: "solo", asyncDir: "/tmp/solo", mode: "single", agents: ["worker"], status: "running", currentTool: "bash" };
		const cases = [
			{ expected: "1 agent running", job: { asyncId: "wf", asyncDir: "/tmp/wf", mode: "workflow", status: "running",
				steps: [0, 1, 2, 3].map((index) => ({ index, workflowKey: `lane-${index}`, runId: `unloaded-${index}`, agent: "scout", status: "running" })) } },
			{ expected: "3 agents running", job: { asyncId: "par", asyncDir: "/tmp/par", mode: "parallel", status: "running", agents: ["a", "b"] } },
			{ expected: "3 agents running", job: { asyncId: "par", asyncDir: "/tmp/par", mode: "parallel", status: "running", agents: ["a", "b"], steps: [], runningSteps: 2 } },
		];
		for (const { expected, job } of cases) {
			withStdoutSize(22, 120, () => {
				const ui = createUiContext();
				renderWidget(ui.ctx as never, [job, solo]);
				assert.match(renderWidgetLines(ui.widgets.at(-1), 120)[0] ?? "", new RegExp(`Async agents · ${expected}`), `${job.asyncId} header should say ${expected}`);
			});
			resetWidgetLayout();
		}
	});

	it("keeps the progressive height when content shrinks but every root job remains", () => {
		resetWidgetLayout();
		withStdoutSize(36, 120, () => {
			const lanes = ["lane-1", "lane-2", "lane-3", "lane-4"].map((key) => ({
				asyncId: `child-${key}`, asyncDir: `/tmp/${key}`, parentWorkflowRunId: "wf", workflowKey: key,
				mode: "single", agents: ["scout"], status: "running", currentTool: "read",
			}));
			const steps = lanes.map((lane, index) => ({ index, workflowKey: lane.workflowKey, runId: lane.asyncId, agent: "scout", status: "running" }));
			const workflow = { asyncId: "wf", asyncDir: "/tmp/wf", mode: "workflow", status: "running", steps };
			const single = { asyncId: "solo", asyncDir: "/tmp/solo", mode: "single", agents: ["worker"], status: "running", currentTool: "bash" };
			const ui = createUiContext();
			renderWidget(ui.ctx as never, [workflow, ...lanes, single]);
			assert.equal(renderWidgetLines(ui.widgets.at(-1), 120).length, 7);

			renderWidget(ui.ctx as never, [{ ...workflow, steps: steps.slice(0, 2) }, lanes[0]!, lanes[1]!, single]);
			const lines = renderWidgetLines(ui.widgets.at(-1), 120);
			assert.equal(lines.length, 7, "dropping two lanes with the same root jobs keeps the locked height");
			assert.doesNotMatch(lines.join("\n"), /lane-3/);
		});
		resetWidgetLayout();
	});

	it("selects the current flat-indexed member from a collapsed parallel group", () => {
		resetWidgetLayout();
		withStdoutSize(22, 120, () => {
			const parallelGroupJob = {
				asyncId: "run-parallel-slice",
				asyncDir: "/tmp/run-parallel-slice",
				status: "running",
				mode: "chain",
				agents: ["producer", "reviewer", "worker"],
				activeParallelGroup: true,
				currentStep: 3,
				chainStepCount: 2,
				parallelGroups: [{ start: 2, count: 2, stepIndex: 1 }],
				steps: [
					{ index: 2, agent: "reviewer", status: "complete", label: "First parallel member", description: "First member task", phase: "first-phase", workflowKey: "first-ref", outputName: "first.md" },
					{ index: 3, agent: "worker", status: "running", label: "Current parallel member", description: "Current member task", phase: "current-phase", workflowKey: "current-ref", outputName: "current.md" },
				],
			};
			const direct = projectAsyncLane(parallelGroupJob);
			assert.equal(direct?.label, "Current parallel member — Current member task");
			assert.equal(direct?.role, "worker");
			assert.equal(direct?.phase, "current-phase");
			assert.equal(direct?.output, "current.md");
			assert.equal(direct?.ref, "current-ref");

			const ui = createUiContext();
			renderWidget(ui.ctx as never, [parallelGroupJob, {
				asyncId: "run-parallel-sibling",
				asyncDir: "/tmp/run-parallel-sibling",
				status: "running",
				mode: "single",
				agents: ["sibling"],
				currentTool: "read",
			}]);
			const lines = renderWidgetLines(ui.widgets.at(-1));
			const text = lines.join("\n");
			assert.match(text, /Current parallel member — Current member task/);
			assert.doesNotMatch(text, /First parallel member — First member task/);
		});
		resetWidgetLayout();
	});

	it("prioritizes failed, blocked, and gate stages over completed history", () => {
		const stages = [
			{ index: 0, agent: "scout", label: "completed-history", workflowKey: "issue-1695.completed-history", status: "complete" },
			{ index: 1, agent: "worker", label: "failed-stage", workflowKey: "issue-1695.failed-stage", status: "failed", error: "stage failed" },
			{ index: 2, agent: "worker", label: "blocked-stage", workflowKey: "issue-1695.blocked-stage", status: "pending", toolBudgetBlocked: true },
			{ index: 3, agent: "reviewer", label: "gate-stage", workflowKey: "issue-1695.gate-stage", status: "complete", review: { status: "blockers" } },
			{ index: 4, agent: "worker", label: "completed-tail", workflowKey: "issue-1695.completed-tail", status: "complete" },
		];
		const workflowGraph = {
			runId: "workflow-priority",
			mode: "workflow",
			phases: [{ title: "issue-1695 staged lane", nodeIds: stages.map((stage) => stage.workflowKey) }],
			nodes: stages.map((stage) => ({
				id: stage.workflowKey,
				kind: "step",
				agent: stage.agent,
				label: stage.label,
				status: stage.status === "complete" ? "completed" : stage.status === "failed" ? "failed" : "pending",
				flatIndex: stage.index,
				stepIndex: stage.index,
			})),
			currentNodeId: "issue-1695.failed-stage",
		};
		const text = buildWidgetLines([{
			asyncId: "workflow-priority",
			asyncDir: "/tmp/workflow-priority",
			status: "running",
			mode: "workflow",
			agents: ["scout", "worker", "reviewer"],
			currentStep: 1,
			stepsTotal: stages.length,
			workflowGraph,
			steps: stages,
		}], theme, 220, true).join("\n");
		const rowIndex = (label: string): number => text.split("\n").findIndex((line) => line.includes(label));
		const completed = rowIndex("completed-history");
		const failed = rowIndex("failed-stage");
		const blocked = rowIndex("blocked-stage");
		const gate = rowIndex("gate-stage");
		assert.ok(completed >= 0 && failed >= 0 && blocked >= 0 && gate >= 0, text);
		assert.ok(failed < completed, `failed stage should precede completed history:\n${text}`);
		assert.ok(blocked < completed, `blocked stage should precede completed history:\n${text}`);
		assert.ok(gate < completed, `gate stage should precede completed history:\n${text}`);
	});

	it("uses a single collapsed widget line when the terminal has almost no spare rows", () => {
		resetWidgetLayout();
		withStdoutSize(20, 120, () => {
			const ui = createUiContext();
			renderWidget(ui.ctx as never, [{
				asyncId: "run-tiny",
				asyncDir: "/tmp/run-tiny",
				status: "running",
				agents: ["worker"],
				currentTool: "read",
			}]);

			const lines = renderWidgetLines(ui.widgets.at(-1));
			assert.equal(lines.length, 1);
			assert.match(lines[0] ?? "", /subagents \(1 agent running [\dhms]+\)/);
		});
		resetWidgetLayout();
	});

	it("shows explicit overflow counts for hidden work", () => {
		const lines = buildWidgetLines([
			{ asyncId: "run-1", asyncDir: "/tmp/1", status: "running", agents: ["a1"] },
			{ asyncId: "run-2", asyncDir: "/tmp/2", status: "running", agents: ["a2"] },
			{ asyncId: "run-3", asyncDir: "/tmp/3", status: "running", agents: ["a3"] },
			{ asyncId: "run-4", asyncDir: "/tmp/4", status: "running", agents: ["a4"] },
			{ asyncId: "run-5", asyncDir: "/tmp/5", status: "running", agents: ["a5"] },
		], theme, 120);

		assert.match(lines.join("\n"), /\+1 more \(1 running\)/);
	});

	it("counts hidden queued work even when a visible running agent name contains queued", () => {
		const lines = buildWidgetLines([
			{ asyncId: "run-1", asyncDir: "/tmp/1", status: "running", agents: ["queued-scanner"] },
			{ asyncId: "run-2", asyncDir: "/tmp/2", status: "running", agents: ["a2"] },
			{ asyncId: "run-3", asyncDir: "/tmp/3", status: "running", agents: ["a3"] },
			{ asyncId: "run-4", asyncDir: "/tmp/4", status: "running", agents: ["a4"] },
			{ asyncId: "queued-1", asyncDir: "/tmp/q", status: "queued", agents: ["planner"] },
		], theme, 120);

		assert.match(lines.join("\n"), /\+1 more \(1 queued\)/);
	});

	it("advances running widget glyphs when progress seed changes", () => {
		const first = buildWidgetLines([
			{ asyncId: "run-progress", asyncDir: "/tmp/run", status: "running", agents: ["worker"], updatedAt: 11 },
			{ asyncId: "run-other", asyncDir: "/tmp/other", status: "running", agents: ["scout"], updatedAt: 0 },
		], theme, 120);
		const second = buildWidgetLines([
			{ asyncId: "run-progress", asyncDir: "/tmp/run", status: "running", agents: ["worker"], updatedAt: 12 },
			{ asyncId: "run-other", asyncDir: "/tmp/other", status: "running", agents: ["scout"], updatedAt: 0 },
		], theme, 120);

		assert.notEqual(firstGrapheme(first[0] ?? ""), firstGrapheme(second[0] ?? ""), "header glyph should advance from changed progress");
		assert.notEqual(firstRunningGlyph(first[1] ?? ""), firstRunningGlyph(second[1] ?? ""), "job glyph should advance from changed progress");

		const firstStep = buildWidgetLines([{
			asyncId: "run-step-progress",
			asyncDir: "/tmp/run-step",
			status: "running",
			agents: ["worker"],
			stepsTotal: 1,
			updatedAt: 20,
			steps: [{ agent: "worker", status: "running", currentToolStartedAt: 10 }],
		}], theme, 120);
		const secondStep = buildWidgetLines([{
			asyncId: "run-step-progress",
			asyncDir: "/tmp/run-step",
			status: "running",
			agents: ["worker"],
			stepsTotal: 1,
			updatedAt: 20,
			steps: [{ agent: "worker", status: "running", currentToolStartedAt: 11 }],
		}], theme, 120);
		assert.notEqual(
			firstRunningGlyph(firstStep.find((line) => line.includes("Step 1/1")) ?? ""),
			firstRunningGlyph(secondStep.find((line) => line.includes("Step 1/1")) ?? ""),
			"step glyph should advance from changed step progress",
		);
	});

	it("keeps running widget glyphs stable across unrelated renders of the same frame", () => {
		const originalNow = Date.now;
		const job = {
			asyncId: "run-stable",
			asyncDir: "/tmp/run",
			status: "running",
			agents: ["worker"],
			startedAt: 1_000,
			updatedAt: 3_000,
			currentTool: "read",
			currentToolStartedAt: 2_000,
			lastActivityAt: 2_500,
		};
		try {
			Date.now = () => 1_000;
			const first = buildWidgetLines([job], theme, 120, false, 0);
			Date.now = () => 1_125;
			const second = buildWidgetLines([job], theme, 120, false, 0);
			const third = buildWidgetLines([job], theme, 120, false, 1);
			const withoutRunningGlyphs = (lines: string[]) => lines.map((line) => line.replace(/[⠋⠙⠹⠸⠼⠴⠦⠧⠇⠏]/gu, ""));

			assert.deepEqual(second, first, "unrelated renders of the same frame must not retick the glyph");
			assert.notDeepEqual(third, first);
			assert.deepEqual(withoutRunningGlyphs(third), withoutRunningGlyphs(first), "only the running glyph should change");
			assert.notEqual(firstGrapheme(first[1] ?? ""), firstGrapheme(third[1] ?? ""));
		} finally {
			Date.now = originalNow;
		}
	});

	it("advances component running glyphs with the render clock", () => {
		const originalNow = Date.now;
		let renderRequests = 0;
		try {
			Date.now = () => 1_000;
			const ui = createUiContext();
			renderWidget(ui.ctx as never, [{
				asyncId: "run-stable",
				asyncDir: "/tmp/run",
				status: "running",
				mode: "parallel",
				agents: ["reviewer"],
				activeParallelGroup: true,
				runningSteps: 1,
				completedSteps: 0,
				stepsTotal: 1,
				updatedAt: 1_000,
				steps: [{ index: 0, agent: "reviewer", status: "running" }],
			}, {
				asyncId: "run-other",
				asyncDir: "/tmp/other",
				status: "running",
				mode: "single",
				agents: ["scout"],
				updatedAt: 1_000,
			}]);
			const component = (ui.widgets.at(-1) as (_tui: { requestRender(): void }, widgetTheme: typeof theme) => { render(width: number): string[] })(
				{ requestRender: () => { renderRequests += 1; } },
				theme,
			);
			const first = component.render(180);

			Date.now = () => 2_000;
			const second = component.render(180);
			const withoutRunningGlyphs = (lines: string[]) => lines.map((line) => line.replace(/[⠋⠙⠹⠸⠼⠴⠦⠧⠇⠏]/gu, ""));

			assert.equal(renderRequests, 0, "the component must not own the repaint cadence");
			assert.notDeepEqual(second, first, "the animation clock should advance quiet running glyphs");
			assert.deepEqual(withoutRunningGlyphs(second), withoutRunningGlyphs(first), "only running glyphs should change");
			assert.notEqual(firstRunningGlyph(first[0] ?? ""), firstRunningGlyph(second[0] ?? ""), "header glyph should advance");
			assert.notEqual(firstRunningGlyph(first[1] ?? ""), firstRunningGlyph(second[1] ?? ""), "job glyph should advance");
			assert.notEqual(
				firstRunningGlyph(first.find((line) => line.includes("reviewer · running")) ?? ""),
				firstRunningGlyph(second.find((line) => line.includes("reviewer · running")) ?? ""),
				"step glyph should advance",
			);
		} finally {
			Date.now = originalNow;
			renderWidget(createUiContext().ctx as never, []);
		}
	});

	it("memoizes component render output by width and animation frame", () => {
		const originalNow = Date.now;
		let themeCalls = 0;
		const countingTheme = {
			fg: (_name: string, text: string) => {
				themeCalls += 1;
				return text;
			},
			bold: (text: string) => text,
		};
		try {
			Date.now = () => 1_000;
			const ui = createUiContext();
			renderWidget(ui.ctx as never, [{ asyncId: "run-stable", asyncDir: "/tmp/run", status: "running", agents: ["scout"], updatedAt: 1_000 }]);
			const component = (ui.widgets.at(-1) as (_tui: unknown, widgetTheme: typeof theme) => { render(width: number): string[] })(undefined, countingTheme);
			const first = component.render(180);
			const callsAfterFirst = themeCalls;

			assert.equal(component.render(180), first);
			assert.equal(themeCalls, callsAfterFirst, "same width and frame should reuse the rendered lines");

			component.render(120);
			assert.ok(themeCalls > callsAfterFirst, "a width change should rebuild lines");
			const callsAfterWidthChange = themeCalls;

			Date.now = () => 2_000;
			component.render(120);
			assert.ok(themeCalls > callsAfterWidthChange, "an animation-frame change should rebuild lines");
		} finally {
			Date.now = originalNow;
			renderWidget(createUiContext().ctx as never, []);
		}
	});

	it("does not animate queued-only widgets", () => {
		const originalNow = Date.now;
		try {
			Date.now = () => 1_000;
			const ui = createUiContext();
			renderWidget(ui.ctx as never, [{ asyncId: "queued-only", asyncDir: "/tmp/queued", status: "queued", agents: ["planner"] }]);
			const component = (ui.widgets.at(-1) as (_tui: unknown, widgetTheme: typeof theme) => { render(width: number): string[] })(undefined, theme);
			const first = component.render(180);
			Date.now = () => 1_250;
			assert.deepEqual(component.render(180), first);
			assert.equal(ui.renderRequests, 0);
		} finally {
			Date.now = originalNow;
			renderWidget(createUiContext().ctx as never, []);
		}
	});

	it("clears legacy result row animation timers", async () => {
		let ticks = 0;
		const context = {
			state: { subagentResultAnimationTimer: setInterval(() => { ticks += 1; }, 10) },
		};
		try {
			clearLegacyResultAnimationTimer(context);
			await new Promise((resolve) => setTimeout(resolve, 50));
			assert.equal(context.state.subagentResultAnimationTimer, undefined);
			assert.equal(ticks, 0, "legacy timer should be cleared before it can tick");
		} finally {
			if (context.state.subagentResultAnimationTimer) clearInterval(context.state.subagentResultAnimationTimer);
		}
	});

	it("does not refresh running widgets at animation cadence", async () => {
		const ui = createUiContext();
		renderWidget(ui.ctx as never, [{ asyncId: "run-static", asyncDir: "/tmp/run", status: "running", agents: ["scout"] }]);
		const initialWidgetCount = ui.widgets.length;
		await new Promise((resolve) => setTimeout(resolve, 190));
		assert.equal(ui.widgets.length, initialWidgetCount, "running widget should wait for status updates instead of animation ticks");
		assert.equal(ui.renderRequests, 0);

		renderWidget(ui.ctx as never, []);
		const afterClearCount = ui.widgets.length;
		await new Promise((resolve) => setTimeout(resolve, 190));
		assert.equal(ui.widgets.length, afterClearCount, "cleared widget should stay quiet");
		assert.equal(ui.widgets.at(-1), undefined);
	});
});

	it("renders running and terminal jobs without crashing", () => {
		const lines = buildWidgetLines([
			{ asyncId: "run-behavior", asyncDir: "/tmp/behavior", status: "running", mode: "single", agents: ["reviewer"], task: "Review the auth flow" },
			{ asyncId: "run-done", asyncDir: "/tmp/done-b", status: "complete", mode: "single", agents: ["worker"], startedAt: 0, updatedAt: 1 },
		], theme, 120);
		assert.ok(lines.length > 0, "rendering produced output");
		assert.ok(lines.join("\n").includes("reviewer"), "running job names its agent");
	});

	it("renders running jobs ahead of queued summaries", () => {
		const lines = buildWidgetLines([
			{ asyncId: "run-queued", asyncDir: "/tmp/q", status: "queued", mode: "single", agents: ["worker"] },
			{ asyncId: "run-active", asyncDir: "/tmp/a", status: "running", mode: "single", agents: ["reviewer"] },
		], theme, 120);
		const text = lines.join("\n");
		const active = text.indexOf("reviewer");
		const queued = text.indexOf("1 queued");
		assert.ok(active !== -1 && queued !== -1, "both jobs are rendered");
		assert.ok(active < queued, "the running job is rendered before the queued summary");
	});

	it("keeps every widget line within the terminal width for wide-character tasks", () => {
		const lines = buildWidgetLines([
			{ asyncId: "run-wide", asyncDir: "/tmp/wide", status: "running", mode: "single", agents: ["reviewer"], task: "审核认证流程的每一处边界。".repeat(6) },
		], theme, 60);
		assert.ok(lines.length > 0);
		for (const line of lines) assert.ok(visibleWidth(line) <= 61, `line exceeds width: ${JSON.stringify(line)}`);
	});
});
