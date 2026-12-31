import * as fc from "fast-check";
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { parseFrontmatter, parseFrontmatterList, parseUnquotedList } from "../../../src/agents/frontmatter.ts";

const flatKey = fc.stringMatching(/^[a-zA-Z][a-zA-Z0-9-]{0,11}$/u);
const flatValue = fc.stringMatching(/^[a-zA-Z0-9 ._/:()]{1,24}$/u).filter((value) => value.trim() === value);
const bodyText = fc.stringMatching(/^[a-zA-Z0-9 .\n]{0,40}$/u);
const listItem = fc.stringMatching(/^[a-zA-Z0-9 ._\/-]{1,16}$/u)
	.filter((value) => value.trim() === value)
	.filter((value) => !value.startsWith("-"));

describe("parseFrontmatter property tests", () => {
	it("never throws on arbitrary input and keeps every value a string", () => {
		fc.assert(
			fc.property(fc.string({ minLength: 0, maxLength: 80, unit: "binary" }), (content) => {
				const parsed = parseFrontmatter(content);
				assert.equal(typeof parsed.body, "string");
				for (const value of Object.values(parsed.frontmatter)) assert.equal(typeof value, "string");
			}),
			{ numRuns: 500 },
		);
		fc.assert(
			fc.property(fc.string({ maxLength: 60, unit: "binary" }), (raw) => {
				const list = parseFrontmatterList(raw);
				if (list !== undefined) for (const item of list) assert.equal(typeof item, "string");
				const unquoted = parseUnquotedList(raw);
				if (unquoted !== undefined) for (const item of unquoted) assert.equal(typeof item, "string");
			}),
			{ numRuns: 500 },
		);
	});

	it("round-trips flat key/value documents exactly", () => {
		const entries = fc.uniqueArray(fc.tuple(flatKey, flatValue), { maxLength: 5, selector: (entry) => entry[0] });
		fc.assert(
			fc.property(entries, bodyText, (pairs, body) => {
				const doc = `---\n${pairs.map(([key, value]) => `${key}: ${value}`).join("\n")}\n---\n${body}`;
				const parsed = parseFrontmatter(doc);
				for (const [key, value] of pairs) assert.equal(parsed.frontmatter[key], value, `key ${key}`);
				assert.equal(parsed.body, body.trim());
			}),
			{ numRuns: 500 },
		);
	});

	it("round-trips frontmatter list items through comma joining", () => {
		const items = fc.uniqueArray(listItem, { maxLength: 4 }).filter((values) => values.every((value) => !value.includes(",")));
		fc.assert(
			fc.property(items, (values) => {
				assert.deepEqual(parseFrontmatterList(values.join(", ")), values);
				assert.deepEqual(parseUnquotedList(values.join(", ")), values);
				assert.deepEqual(parseFrontmatterList(values.map((value) => `- ${value}`).join("\n")), values);
			}),
			{ numRuns: 500 },
		);
	});
});
