import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
	buildWorktreeNaming,
	findWorktreeTaskCwdConflict,
	formatWorktreeDiffSummary,
	normalizeWorktreeBaseRef,
	normalizeWorktreeBranchPrefix,
	resolveWorktreeProvider,
} from "../../src/runs/shared/worktree.ts";

describe("worktree smoke", () => {
	it("exposes the worktree entry surface", () => {
		for (const entry of [buildWorktreeNaming, findWorktreeTaskCwdConflict, formatWorktreeDiffSummary, normalizeWorktreeBaseRef, normalizeWorktreeBranchPrefix, resolveWorktreeProvider]) {
			assert.equal(typeof entry, "function");
		}
	});

	it("normalizes base refs and branch prefixes", () => {
		assert.equal(normalizeWorktreeBaseRef(undefined), undefined);
		assert.equal(normalizeWorktreeBaseRef("HEAD"), "HEAD");
		assert.throws(() => normalizeWorktreeBaseRef("main..other"));
		assert.equal(typeof normalizeWorktreeBranchPrefix(undefined), "string");
		assert.equal(normalizeWorktreeBranchPrefix("pi/"), "pi/");
	});

	it("builds deterministic naming from a run id", () => {
		const naming = buildWorktreeNaming({ runId: "run-abcdef", index: 0, agent: "worker", label: "refactor" });
		assert.ok(naming.requestedBranch.includes("refactor"));
		assert.ok(naming.sanitizedPathComponent.length > 0);
		assert.equal(naming.label, "refactor");
		assert.equal(buildWorktreeNaming({ runId: "run-abcdef", index: 0, agent: "worker", label: "refactor" }).sanitizedPathComponent, naming.sanitizedPathComponent);
		assert.throws(() => buildWorktreeNaming({ runId: "  ", index: 0 }));
	});

	it("resolves the provider and keeps diff summary pure", () => {
		assert.equal(resolveWorktreeProvider(undefined), "native");
		assert.throws(() => resolveWorktreeProvider("bogus" as never));
		assert.equal(formatWorktreeDiffSummary([]), "");
		assert.equal(findWorktreeTaskCwdConflict([], "/tmp/project"), undefined);
	});
});
