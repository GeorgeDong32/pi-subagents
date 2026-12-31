import * as fc from "fast-check";
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { formatStoredParallelHandoffCleanup, isTerminalParallelHandoffChildStatus } from "../../../src/runs/shared/parallel-handoff.ts";

const childStatuses = ["pending", "running", "completed", "complete", "failed", "paused", "stopped", "detached", "rejected"];
const storedClaims = [
	fc.constant(undefined),
	fc.constant({ state: "active" }),
	fc.constant({ state: "terminal-eligible" }),
	fc.constant({ state: "superseded-eligible" }),
	fc.constant({ state: "unknown" }),
	fc.constant({ state: "terminal-blocked", reason: "stale attestation" }),
] as const;

function eligibilityLine(output: string): string {
	return output.match(/^Cleanup eligibility: (\S+)$/m)?.[1] ?? "";
}

function hasLiveChild(children: Array<{ status: string }>, tasks: unknown[]): boolean {
	return children.some((child) => !isTerminalParallelHandoffChildStatus(child.status)) || (children.length === 0 && tasks.length > 0);
}

describe("worktree cleanup eligibility state machine property tests", () => {
	it("under arbitrary child-status sequences a live child always forces active and blocks removal", () => {
		fc.assert(
			fc.property(
				fc.array(fc.constantFrom(...childStatuses), { minLength: 0, maxLength: 4 }),
				fc.constantFrom(...storedClaims),
				(statuses, claim) => {
					const tasks = [{ index: 0, path: "/repo/.worktrees/w0", branch: "subagent/w0" }];
					const manifest = {
						version: 1 as const,
						runId: "run-property",
						groups: [{
							baseCommit: "abc123",
							repoRoot: "/repo",
							cleanup: { state: "complete" as const, tasks },
							children: statuses.map((status) => ({ status })),
						}],
						...(claim !== undefined ? { cleanupEligibility: claim } : {}),
					};
					const output = formatStoredParallelHandoffCleanup("/unused/manifest.json", manifest as never);
					const state = eligibilityLine(output);
					if (hasLiveChild(statuses.map((status) => ({ status })), tasks)) {
						assert.equal(state, "active", `statuses ${statuses.join(",")} with claim ${JSON.stringify(claim)} must stay active:\n${output}`);
					}
				},
			),
			{ numRuns: 400 },
		);
	});

	it("never reports active once every child is terminal, whatever the stored claim says", () => {
		fc.assert(
			fc.property(
				fc.array(fc.constantFrom("completed", "complete", "failed", "paused", "stopped", "rejected"), { minLength: 1, maxLength: 4 }),
				fc.constantFrom(...storedClaims),
				(statuses, claim) => {
					const manifest = {
						version: 1 as const,
						runId: "run-property",
						groups: [{
							baseCommit: "abc123",
							repoRoot: "/repo",
							cleanup: { state: "complete" as const, tasks: [{ index: 0, path: "/repo/.worktrees/w0", branch: "subagent/w0" }] },
							children: statuses.map((status) => ({ status })),
						}],
						...(claim !== undefined ? { cleanupEligibility: claim } : {}),
					};
					const output = formatStoredParallelHandoffCleanup("/unused/manifest.json", manifest as never);
					assert.notEqual(eligibilityLine(output), "active", `all-terminal children ${statuses.join(",")} must not be reported active:\n${output}`);
				},
			),
			{ numRuns: 400 },
		);
	});

	it("a stored eligible-looking claim without recorded evidence never grants eligibility", () => {
		fc.assert(
			fc.property(
				fc.array(fc.constantFrom("completed", "complete", "failed", "paused", "stopped", "rejected"), { minLength: 1, maxLength: 3 }),
				fc.constantFrom(...storedClaims),
				(statuses, claim) => {
					const manifest = {
						version: 1 as const,
						runId: "run-property",
						groups: [{
							baseCommit: "abc123",
							repoRoot: "/repo",
							cleanup: { state: "complete" as const, tasks: [{ index: 0, path: "/repo/.worktrees/w0", branch: "subagent/w0" }] },
							children: statuses.map((status) => ({ status })),
						}],
						...(claim !== undefined ? { cleanupEligibility: claim } : {}),
					};
					const output = formatStoredParallelHandoffCleanup("/unused/manifest.json", manifest as never);
					const state = eligibilityLine(output);
					assert.notEqual(state, "terminal-eligible");
					assert.notEqual(state, "superseded-eligible");
				},
			),
			{ numRuns: 400 },
		);
	});
});
