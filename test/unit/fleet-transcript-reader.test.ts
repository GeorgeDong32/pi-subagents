import assert from "node:assert/strict";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { describe, it } from "node:test";
import * as fc from "fast-check";
import { initTheme } from "@earendil-works/pi-coding-agent";
import type { MarkdownTheme } from "@earendil-works/pi-tui";
import { renderFleetTranscript } from "../../src/tui/fleet-transcript.ts";
import { FleetTranscriptReader, readFleetTranscript, type FleetTranscript, type FleetTranscriptEvent } from "../../src/shared/fleet-transcript-reader.ts";

initTheme("dark");

const theme = {
	fg: (_name: string, text: string) => text,
	bold: (text: string) => text,
};

const markdownTheme: MarkdownTheme = {
	heading: (text) => text,
	link: (text) => text,
	linkUrl: (text) => text,
	code: (text) => text,
	codeBlock: (text) => text,
	codeBlockBorder: (text) => text,
	quote: (text) => text,
	quoteBorder: (text) => text,
	hr: (text) => text,
	listBullet: (text) => text,
	bold: (text) => text,
	italic: (text) => text,
	strikethrough: (text) => text,
	underline: (text) => text,
};

type Record = Record<string, unknown>;

const line = (record: Record): string => `${JSON.stringify(record)}\n`;
const assistant = (text: string, ts = 1): Record => ({ recordType: "message", role: "assistant", text, ts });
const toolStart = (toolCallId: string, name: string, ts = 1): Record => ({ recordType: "tool_start", toolCallId, toolName: name, argsPreview: `${name}.ts`, ts });
const toolResult = (toolCallId: string, name: string, text: string, ts = 2): Record => ({ recordType: "message", role: "toolResult", toolCallId, toolName: name, text, isError: false, ts });

function tempTranscript(): { root: string; transcriptPath: string } {
	const root = fs.mkdtempSync(path.join(os.tmpdir(), "pi-fleet-transcript-reader-"));
	return { root, transcriptPath: path.join(root, "child-transcript.jsonl") };
}

function append(transcriptPath: string, text: string): void {
	fs.appendFileSync(transcriptPath, text, "utf-8");
}

function texts(transcript: FleetTranscript): string[] {
	return transcript.events.map((event) => event.kind === "tool" ? `${event.name}:${event.status}:${event.output ?? ""}` : `${event.kind}:${event.text}`);
}

describe("incremental fleet transcript reader", () => {
	it("carries a half-written final line into the next read without counting it malformed", () => {
		const { root, transcriptPath } = tempTranscript();
		try {
			const reader = new FleetTranscriptReader(transcriptPath, { trustedRoots: [root] });
			append(transcriptPath, `${line(assistant("First", 1))}{"recordType":"message","role":"assist`);
			let transcript = reader.read();
			assert.deepEqual(texts(transcript), ["assistant:First"]);
			assert.equal(transcript.warning, undefined);

			append(transcriptPath, `ant","text":"Second","ts":2}\n${line(toolStart("read-1", "read", 3))}{"recordType":"mess`);
			transcript = reader.read();
			assert.deepEqual(texts(transcript), ["assistant:First", "assistant:Second", "read:running:"]);
			assert.equal(transcript.warning, undefined);

			// A complete final record without its newline shows at once and is not repeated once the newline lands.
			append(transcriptPath, `age","role":"toolResult","toolCallId":"read-1","toolName":"read","text":"contents","ts":4}`);
			transcript = reader.read();
			assert.deepEqual(texts(transcript), ["assistant:First", "assistant:Second", "read:complete:contents"]);
			append(transcriptPath, `\n${line(assistant("Third", 5))}`);
			transcript = reader.read();
			assert.deepEqual(texts(transcript), ["assistant:First", "assistant:Second", "read:complete:contents", "assistant:Third"]);
			assert.equal(transcript.warning, undefined);
			assert.equal(readFleetTranscript(transcriptPath, { trustedRoots: [root] }).warning, undefined);
		} finally {
			fs.rmSync(root, { recursive: true, force: true });
		}
	});

	it("trims the sliding window from the head and forgets trimmed tools for later results", () => {
		const { root, transcriptPath } = tempTranscript();
		try {
			const reader = new FleetTranscriptReader(transcriptPath, { trustedRoots: [root], maxRecords: 5 });
			append(transcriptPath, line(assistant("Start", 1)) + [
				line(toolStart("a", "read", 2)),
				line(toolResult("a", "read", "a-contents", 4)),
				line(assistant("Middle", 4)),
				line(toolStart("b", "read", 5)),
			].join(""));
			assert.deepEqual(texts(reader.read()), ["assistant:Start", "read:complete:a-contents", "assistant:Middle", "read:running:"]);
			assert.equal(reader.read().truncated, false);

			// Five more lines leave lines 6-10 in the window: `b`'s start leaves while its result stays, so the result stands alone, as in a full read.
			append(transcriptPath, [
				line(toolResult("b", "read", "b-contents", 6)),
				line(toolStart("c", "bash", 7)),
				line(toolResult("c", "bash", "c-output", 8)),
				line(assistant("End", 9)),
				line(toolStart("d", "read", 10)),
			].join(""));
			const transcript = reader.read();
			assert.equal(transcript.truncated, true);
			const full = readFleetTranscript(transcriptPath, { trustedRoots: [root], maxRecords: 5 });
			assert.deepEqual(transcript.events, full.events);
			assert.deepEqual(texts(transcript), ["read:complete:b-contents", "bash:complete:c-output", "assistant:End", "read:running:"]);

			// The same boundary again for `c`, and a result whose start left the window creates its own tool.
			append(transcriptPath, `${line(toolResult("d", "read", "d-contents", 11))}${line(assistant("End 2", 12))}`);
			const trimmed = reader.read();
			assert.deepEqual(trimmed.events, readFleetTranscript(transcriptPath, { trustedRoots: [root], maxRecords: 5 }).events);
			assert.deepEqual(texts(trimmed), ["bash:complete:c-output", "assistant:End", "read:complete:d-contents", "assistant:End 2"]);
		} finally {
			fs.rmSync(root, { recursive: true, force: true });
		}
	});

	it("rereads a truncated or replaced file from the start and accumulates metadata across reads", () => {
		const { root, transcriptPath } = tempTranscript();
		try {
			const reader = new FleetTranscriptReader(transcriptPath, { trustedRoots: [root], maxRecords: 4 });
			append(transcriptPath, [1, 2, 3, 4, 5, 6].map((index) => line(assistant(`Long-${index}`))).join(""));
			let transcript = reader.read();
			assert.equal(transcript.truncated, true);
			assert.deepEqual(texts(transcript), ["assistant:Long-3", "assistant:Long-4", "assistant:Long-5", "assistant:Long-6"]);

			// Truncated below the offset: everything before is gone and the window flags reset.
			fs.writeFileSync(transcriptPath, [1, 2].map((index) => line(assistant(`Short-${index}`))).join(""));
			transcript = reader.read();
			assert.equal(transcript.truncated, false);
			assert.deepEqual(texts(transcript), ["assistant:Short-1", "assistant:Short-2"]);

			// A malformed line is reported once and stays reported while later lines append.
			append(transcriptPath, `{not json}\n${line(assistant("After", 3))}`);
			transcript = reader.read();
			assert.deepEqual(texts(transcript), ["assistant:Short-1", "assistant:Short-2", "assistant:After"]);
			assert.equal(transcript.readFailed, undefined);
			assert.match(transcript.warning ?? "", /Skipped 1 malformed transcript record\./);
			append(transcriptPath, line(assistant("Later", 4)));
			transcript = reader.read();
			assert.deepEqual(texts(transcript), ["assistant:Short-2", "assistant:After", "assistant:Later"]);
			assert.match(transcript.warning ?? "", /Skipped 1 malformed transcript record\./);

			// Replaced by a new inode (rename over): a full reread even though the file is now larger than the offset.
			const replacement = `${transcriptPath}.new`;
			fs.writeFileSync(replacement, [1, 2, 3, 4, 5].map((index) => line(assistant(`Fresh-${index}`))).join(""));
			fs.renameSync(replacement, transcriptPath);
			transcript = reader.read();
			assert.equal(transcript.truncated, true);
			assert.deepEqual(texts(transcript), ["assistant:Fresh-2", "assistant:Fresh-3", "assistant:Fresh-4", "assistant:Fresh-5"]);
			assert.equal(transcript.warning, undefined);

			// An in-place rewrite keeps the inode and may keep the length, so consumed bytes are compared, not just the length.
			const sameSize = [1, 2].map((index) => line(assistant(`Same-${index}`))).join("");
			fs.writeFileSync(transcriptPath, sameSize);
			assert.deepEqual(texts(reader.read()), ["assistant:Same-1", "assistant:Same-2"]);
			const fixed = new Date(1_700_000_000_000);
			fs.utimesSync(transcriptPath, fixed, fixed);
			reader.read();
			fs.writeFileSync(transcriptPath, sameSize.replace("Same-1", "Same-9"));
			fs.utimesSync(transcriptPath, fixed, fixed);
			assert.deepEqual(texts(reader.read()), ["assistant:Same-9", "assistant:Same-2"]);
			fs.writeFileSync(transcriptPath, [1, 2, 3].map((index) => line(assistant(`Grown-${index}`))).join(""));
			assert.deepEqual(texts(reader.read()), ["assistant:Grown-1", "assistant:Grown-2", "assistant:Grown-3"]);
		} finally {
			fs.rmSync(root, { recursive: true, force: true });
		}
	});

	it("keeps parsed event identity across reads so the render cache hits, matching a full render line by line", () => {
		const { root, transcriptPath } = tempTranscript();
		try {
			let codeBlockCalls = 0;
			const countingTheme: MarkdownTheme = { ...markdownTheme, codeBlock: (text) => { codeBlockCalls++; return text; } };
			const reader = new FleetTranscriptReader(transcriptPath, { trustedRoots: [root] });
			append(transcriptPath, [
				line(assistant("## Result\n\n```ts\nconst answer = 42;\n```", 1)),
				line(toolStart("read-1", "read", 2)),
				line(toolResult("read-1", "read", "const contents = true;", 3)),
			].join(""));
			let transcript = reader.read();
			const firstRender = renderFleetTranscript(transcript, 60, theme as never, countingTheme, { expandedTools: true });
			assert.ok(codeBlockCalls > 0, "the assistant Markdown was rendered once");
			const callsAfterFirstRender = codeBlockCalls;
			const history: FleetTranscriptEvent[] = [...transcript.events];

			append(transcriptPath, line(assistant("Follow-up", 4)));
			transcript = reader.read();
			assert.equal(transcript.events.length, history.length + 1);
			for (const [index, event] of history.entries()) assert.equal(transcript.events[index], event);
			const secondRender = renderFleetTranscript(transcript, 60, theme as never, countingTheme, { expandedTools: true });
			assert.equal(codeBlockCalls, callsAfterFirstRender, "history is not rendered again");
			assert.deepEqual(secondRender.slice(0, firstRender.length), firstRender);
			const full = readFleetTranscript(transcriptPath, { trustedRoots: [root] });
			assert.deepEqual(transcript.events, full.events);
			assert.deepEqual(secondRender, renderFleetTranscript(full, 60, theme as never, countingTheme, { expandedTools: true }));

			const beforeResize = codeBlockCalls;
			renderFleetTranscript(transcript, 48, theme as never, countingTheme, { expandedTools: true });
			assert.ok(codeBlockCalls > beforeResize, "a width change renders again");
			assert.equal(transcript.readFailed, undefined);
		} finally {
			fs.rmSync(root, { recursive: true, force: true });
		}
	});

	it("matches a full read after every append for random record streams split at random bytes", () => {
		const record = fc.tuple(
			fc.constantFrom("assistant", "user", "tool-start", "tool-result", "tool-end", "stderr", "garbage", "blank"),
			fc.integer({ min: 0, max: 5 }),
			fc.integer({ min: 0, max: 7 }),
		).map(([kind, tool, tick]): string => {
			const id = `t${tool}`;
			switch (kind) {
				case "assistant": return line({ recordType: "message", role: "assistant", text: `answer ${tick}`, ts: tick });
				case "user": return line({ recordType: "message", role: "user", text: `please ${tick}`, ts: tick });
				case "tool-start": return line({ recordType: "tool_start", toolCallId: id, toolName: "read", argsPreview: `f${tick}.ts`, ts: tick });
				case "tool-result": return line({ recordType: "message", role: "toolResult", toolCallId: id, toolName: "read", text: `out ${tick}`, isError: tick % 2 === 0, ts: tick });
				case "tool-end": return line({ recordType: "tool_end", toolCallId: id, toolName: "read", isError: false, ts: tick });
				case "stderr": return line({ recordType: "stderr", text: `warn ${tick}`, ts: tick });
				case "garbage": return "{not json}\n";
				default: return "\n";
			}
		});
		fc.assert(fc.property(fc.array(record, { minLength: 1, maxLength: 120 }), fc.integer({ min: 1, max: 9 }), (records, maxRecords) => {
			const { root, transcriptPath } = tempTranscript();
			try {
				const reader = new FleetTranscriptReader(transcriptPath, { trustedRoots: [root], maxRecords });
				const stream = records.join("");
				// Split the stream into random byte chunks so records arrive whole, halved, or merged.
				for (let at = 0; at < stream.length;) {
					const size = 1 + (records.length + at) % 7;
					append(transcriptPath, stream.slice(at, at + size));
					at += size;
					const incremental = reader.read();
					const full = readFleetTranscript(transcriptPath, { trustedRoots: [root], maxRecords });
					assert.deepEqual(incremental.events, full.events);
					assert.equal(incremental.truncated, full.truncated);
				}
				assert.deepEqual(reader.read().events, readFleetTranscript(transcriptPath, { trustedRoots: [root], maxRecords }).events);
			} finally {
				fs.rmSync(root, { recursive: true, force: true });
			}
		}), { numRuns: 400 });
	});
});
