import * as fc from "fast-check";
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { intersectSubagentCapabilityCeilings, type ResolvedSubagentCapabilityCeiling } from "../../../src/runs/shared/capability-ceiling.ts";
import { SUBAGENT_TOOL_NAMES } from "../../../src/shared/subagent-tool-names.ts";

const toolUniverse = [...SUBAGENT_TOOL_NAMES, "custom:tool", "external.bin"];
const agentUniverse = ["worker", "reviewer", "oracle"];

const ceilingArb = fc.record({
	version: fc.constant(1),
	allowedTools: fc.option(fc.array(fc.constantFrom(...toolUniverse), { maxLength: 5 }), { nil: undefined }),
	allowedAgents: fc.option(fc.array(fc.constantFrom(...agentUniverse), { maxLength: 3 }), { nil: undefined }),
	denyExtensions: fc.boolean(),
	sources: fc.constant([]),
});

function effectiveTools(ceiling: ResolvedSubagentCapabilityCeiling, tool: string): boolean {
	return ceiling.allowedTools === undefined
		|| ceiling.allowedTools.includes(tool)
		|| (SUBAGENT_TOOL_NAMES.has(tool) && ceiling.allowedTools.includes("subagent"));
}

function effectiveAgents(ceiling: ResolvedSubagentCapabilityCeiling, agent: string): boolean {
	return ceiling.allowedAgents === undefined || ceiling.allowedAgents.includes(agent);
}

describe("intersectSubagentCapabilityCeilings property tests", () => {
	it("keeps the child inside every ancestor: a stacked child never exceeds its parents", () => {
		fc.assert(
			fc.property(ceilingArb, ceilingArb, (parent, child) => {
				const stacked = intersectSubagentCapabilityCeilings(parent, child);
				assert.ok(stacked, "two defined ceilings must intersect to a defined ceiling");
				for (const tool of toolUniverse) {
					if (stacked.allowedTools !== undefined && stacked.allowedTools.includes(tool)) {
						assert.ok(effectiveTools(parent, tool), `tool ${tool} must be effective in the parent`);
						assert.ok(effectiveTools(child, tool), `tool ${tool} must be effective in the child ceiling`);
					}
				}
				for (const agent of agentUniverse) {
					if (stacked.allowedAgents !== undefined && stacked.allowedAgents.includes(agent)) {
						assert.ok(effectiveAgents(parent, agent), `agent ${agent} must be allowed by the parent`);
						assert.ok(effectiveAgents(child, agent), `agent ${agent} must be allowed by the child ceiling`);
					}
				}
			}),
			{ numRuns: 400 },
		);
	});

	it("denies extensions whenever any layer denies them", () => {
		fc.assert(
			fc.property(ceilingArb, ceilingArb, (a, b) => {
				const stacked = intersectSubagentCapabilityCeilings(a, b);
				assert.equal(stacked?.denyExtensions, a.denyExtensions || b.denyExtensions);
			}),
			{ numRuns: 400 },
		);
	});

	it("intersects symmetrically and associates over three layers", () => {
		fc.assert(
			fc.property(ceilingArb, ceilingArb, ceilingArb, (a, b, c) => {
				const ab = intersectSubagentCapabilityCeilings(a, b);
				const ba = intersectSubagentCapabilityCeilings(b, a);
				assert.deepEqual(ab, ba);
				const left = intersectSubagentCapabilityCeilings(a, intersectSubagentCapabilityCeilings(b, c)!);
				const right = intersectSubagentCapabilityCeilings(intersectSubagentCapabilityCeilings(a, b)!, c);
				assert.deepEqual(left?.allowedTools, right?.allowedTools);
				assert.deepEqual(left?.allowedAgents, right?.allowedAgents);
				assert.equal(left?.denyExtensions, right?.denyExtensions);
			}),
			{ numRuns: 300 },
		);
	});

	it("stacking a ceiling with itself preserves its effective tool set exactly", () => {
		fc.assert(
			fc.property(ceilingArb, (ceiling) => {
				const stacked = intersectSubagentCapabilityCeilings(ceiling, ceiling)!;
				for (const tool of toolUniverse) assert.equal(effectiveTools(stacked, tool), effectiveTools(ceiling, tool), `tool ${tool}`);
				for (const agent of agentUniverse) assert.equal(effectiveAgents(stacked, agent), effectiveAgents(ceiling, agent), `agent ${agent}`);
			}),
			{ numRuns: 300 },
		);
	});
});
