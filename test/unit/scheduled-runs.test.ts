import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
	SCHEDULED_RUN_ACTIONS,
	isScheduledRunAction,
	parseScheduleInterval,
	parseScheduledRunTime,
	scheduledRunStorePath,
	scheduledRunsEnabled,
} from "../../src/runs/background/scheduled-runs.ts";
import type { ExtensionConfig } from "../../src/shared/types.ts";

describe("scheduled-runs smoke", () => {
	it("exposes the scheduled-run entry surface", () => {
		assert.ok(Array.isArray(SCHEDULED_RUN_ACTIONS) && SCHEDULED_RUN_ACTIONS.length > 0);
		assert.equal(typeof isScheduledRunAction, "function");
		assert.equal(typeof scheduledRunsEnabled, "function");
		assert.equal(typeof scheduledRunStorePath, "function");
		assert.equal(typeof parseScheduledRunTime, "function");
		assert.equal(typeof parseScheduleInterval, "function");
	});

	it("classifies known actions and rejects unknown ones", () => {
		for (const action of SCHEDULED_RUN_ACTIONS) assert.ok(isScheduledRunAction(action), String(action));
		assert.equal(isScheduledRunAction("not-an-action"), false);
		assert.equal(isScheduledRunAction(42), false);
	});

	it("parses interval strings and absolute times", () => {
		assert.ok(parseScheduleInterval("30m") > 0);
		assert.ok(parseScheduleInterval("6h") > parseScheduleInterval("30m"));
		assert.throws(() => parseScheduleInterval("nope"));
		const at = parseScheduledRunTime("2030-01-01T00:00:00Z", 0);
		assert.ok(Number.isFinite(at) && at > 0);
		assert.throws(() => parseScheduledRunTime("not-a-time", 0));
	});

	it("keeps the store path deterministic and the gate config-driven", () => {
		const config = { scheduledRuns: { enabled: true } } as unknown as ExtensionConfig;
		const disabled = { scheduledRuns: { enabled: false } } as unknown as ExtensionConfig;
		assert.equal(scheduledRunsEnabled(config), true);
		assert.equal(scheduledRunsEnabled(disabled), false);
		assert.equal(scheduledRunStorePath("/tmp/a"), scheduledRunStorePath("/tmp/a"));
		assert.notEqual(scheduledRunStorePath("/tmp/a"), scheduledRunStorePath("/tmp/b"));
	});
});
