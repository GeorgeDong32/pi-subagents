/**
 * Fleet transcript reading: trusted-path validation, tail reads, and JSONL
 * parsing into display events. Pure data layer — no TUI imports — so both the
 * engine (run status) and the TUI (fleet view) can share one parser.
 *
 * `readFleetTranscript` is a pure one-shot read. `FleetTranscriptReader` keeps
 * that contract for its first read and then tails only the bytes appended since,
 * so events parsed earlier keep their object identity across reads.
 */

import * as fs from "node:fs";
import * as path from "node:path";
import { safeTerminalText as safeDisplayText } from "./display-text.ts";
import { isTrustedRecordedSessionFile } from "./session-file-trust.ts";

const DEFAULT_MAX_RECORDS = 240;
const DEFAULT_MAX_BYTES = 2 * 1024 * 1024;
const MAX_MESSAGE_CHARS = 64 * 1024;

function sanitizeJsonDisplayValue(value: unknown): { value: unknown; changed: boolean } {
	if (typeof value === "string") {
		const safe = safeDisplayText(value);
		return { value: safe, changed: safe !== value };
	}
	if (Array.isArray(value)) {
		const sanitized = value.map(sanitizeJsonDisplayValue);
		return {
			value: sanitized.map((entry) => entry.value),
			changed: sanitized.some((entry) => entry.changed),
		};
	}
	if (value && typeof value === "object") {
		let changed = false;
		const sanitized: Record<string, unknown> = Object.create(null);
		for (const [key, nested] of Object.entries(value)) {
			const safeKey = safeDisplayText(key);
			const safeValue = sanitizeJsonDisplayValue(nested);
			sanitized[safeKey] = safeValue.value;
			changed ||= safeKey !== key || safeValue.changed;
		}
		return { value: changed ? sanitized : value, changed };
	}
	return { value, changed: false };
}

function safeToolArgsPayload(payload: string): string {
	try {
		const sanitized = sanitizeJsonDisplayValue(JSON.parse(payload));
		return sanitized.changed ? JSON.stringify(sanitized.value) : safeDisplayText(payload);
	} catch {
		return safeDisplayText(payload);
	}
}


export type FleetTranscriptEvent =
	| { kind: "assistant"; text: string; model?: string; timestamp?: number }
	| { kind: "user"; text: string; timestamp?: number }
	| { kind: "tool"; toolCallId?: string; name: string; args?: string; argsPayload?: string; output?: string; outputTruncated?: boolean; status: "running" | "complete" | "error"; error?: string; startedAt?: number; endedAt?: number; timestamp?: number }
	| { kind: "notice"; text: string; tone: "muted" | "warning" | "error"; timestamp?: number };

export interface FleetTranscript {
	path: string;
	events: FleetTranscriptEvent[];
	truncated: boolean;
	warning?: string;
	/** The path was refused or the file could not be read, as opposed to a read that only skipped records. */
	readFailed?: true;
}

export interface FleetTranscriptReadOptions {
	trustedRoots: string[];
	trustedFiles?: string[];
	trustedFileRoot?: string;
	maxRecords?: number;
	maxBytes?: number;
}

interface MutableToolEvent {
	kind: "tool";
	toolCallId?: string;
	name: string;
	args?: string;
	argsPayload?: string;
	output?: string;
	outputTruncated?: boolean;
	status: "running" | "complete" | "error";
	error?: string;
	startedAt?: number;
	endedAt?: number;
	timestamp?: number;
	resultSeen?: boolean;
}

export function objectValue(value: unknown): Record<string, unknown> | undefined {
	return value && typeof value === "object" && !Array.isArray(value)
		? value as Record<string, unknown>
		: undefined;
}

function stringValue(value: unknown): string | undefined {
	return typeof value === "string" && value.trim() ? value : undefined;
}

function numberValue(value: unknown): number | undefined {
	return typeof value === "number" && Number.isFinite(value) ? value : undefined;
}

function pathWithin(base: string, candidate: string): boolean {
	const resolvedBase = path.resolve(base);
	const resolvedCandidate = path.resolve(candidate);
	return resolvedCandidate === resolvedBase || resolvedCandidate.startsWith(`${resolvedBase}${path.sep}`);
}

function errorMessage(error: unknown): string {
	return error instanceof Error ? error.message : String(error);
}

function isNotFoundError(error: unknown): boolean {
	return Boolean(objectValue(error)?.code === "ENOENT");
}

function validateTranscriptPath(filePath: string, trustedRoots: string[], trustedFiles: string[] = [], trustedFileRoot?: string): { resolvedPath?: string; warning?: string } {
	if (trustedRoots.length === 0 && (!trustedFileRoot || trustedFiles.length === 0)) return { warning: `Transcript preview has no trusted root: ${filePath}` };
	const resolvedPath = path.resolve(filePath);
	const recordedCandidate = trustedFileRoot
		&& pathWithin(trustedFileRoot, resolvedPath)
		&& trustedFiles.some((file) => path.resolve(file) === resolvedPath);
	if (!trustedRoots.some((root) => pathWithin(root, resolvedPath)) && !recordedCandidate) {
		return { warning: `Transcript is outside trusted roots: ${filePath}` };
	}
	let stat: fs.Stats;
	try {
		stat = fs.lstatSync(resolvedPath);
	} catch (error) {
		if (isNotFoundError(error)) return {};
		return { warning: `Transcript could not be inspected: ${errorMessage(error)}` };
	}
	if (stat.isSymbolicLink()) return { warning: `Transcript preview refused a symlink: ${filePath}` };
	if (!stat.isFile()) return { warning: `Transcript path is not a file: ${filePath}` };
	try {
		const realPath = fs.realpathSync(resolvedPath);
		const realRoots = trustedRoots
			.filter((root) => fs.existsSync(root))
			.map((root) => fs.realpathSync(root));
		if (!realRoots.some((root) => pathWithin(root, realPath)) && !isTrustedRecordedSessionFile(realPath, trustedFiles, trustedFileRoot)) {
			return { warning: `Transcript resolves outside trusted roots: ${filePath}` };
		}
		return { resolvedPath: realPath };
	} catch (error) {
		return { warning: `Transcript path could not be resolved: ${errorMessage(error)}` };
	}
}

function isCompleteRecord(line: string | undefined): boolean {
	if (!line?.trim()) return false;
	try {
		return objectValue(JSON.parse(line)) !== undefined;
	} catch {
		return false;
	}
}

/**
 * Splits a read into the complete lines it holds and how many bytes they cover.
 * The offset stops at the last `\n` so a half-written final line is read again
 * once complete, unless that line already parses as a whole record.
 */
function completeLines(buffer: Buffer, partialFirst: boolean): { lines: string[]; consumed: number } {
	const lastNewline = buffer.lastIndexOf(0x0a);
	let end: number;
	if (lastNewline === buffer.length - 1) end = buffer.length;
	else if (lastNewline === -1) end = partialFirst ? 0 : isCompleteRecord(buffer.toString("utf-8")) ? buffer.length : 0;
	else end = isCompleteRecord(buffer.subarray(lastNewline + 1).toString("utf-8")) ? buffer.length : lastNewline + 1;
	if (end === 0) return { lines: [], consumed: 0 };
	let lines = buffer.subarray(0, end).toString("utf-8").split(/\r?\n/);
	if (partialFirst) lines = lines.slice(1);
	if (lines.at(-1) === "") lines = lines.slice(0, -1);
	return { lines, consumed: end };
}

function clipMessage(text: string): string {
	if (text.length <= MAX_MESSAGE_CHARS) return text;
	return `${text.slice(0, MAX_MESSAGE_CHARS)}\n\n… message truncated`;
}

export function safeTranscriptEvent(event: FleetTranscriptEvent): FleetTranscriptEvent {
	if (event.kind === "assistant") {
		return {
			...event,
			text: safeDisplayText(event.text),
			...(event.model ? { model: safeDisplayText(event.model) } : {}),
		};
	}
	if (event.kind === "user" || event.kind === "notice") {
		return { ...event, text: safeDisplayText(event.text) };
	}
	return {
		kind: "tool",
		...(event.toolCallId !== undefined ? { toolCallId: event.toolCallId } : {}),
		name: safeDisplayText(event.name),
		...(event.args !== undefined ? { args: safeDisplayText(event.args) } : {}),
		...(event.argsPayload !== undefined ? { argsPayload: safeToolArgsPayload(event.argsPayload) } : {}),
		...(event.output !== undefined ? { output: safeDisplayText(event.output) } : {}),
		...(event.outputTruncated !== undefined ? { outputTruncated: event.outputTruncated } : {}),
		status: event.status,
		...(event.error !== undefined ? { error: safeDisplayText(event.error) } : {}),
		...(event.startedAt !== undefined ? { startedAt: event.startedAt } : {}),
		...(event.endedAt !== undefined ? { endedAt: event.endedAt } : {}),
		...(event.timestamp !== undefined ? { timestamp: event.timestamp } : {}),
	};
}

interface ParserEntry {
	line: number;
	event: FleetTranscriptEvent;
	/** Sanitized display copy, dropped whenever a running tool changes. */
	safe?: FleetTranscriptEvent;
	/** Tool only: the result line that completed it, and what a parse that no longer sees its start shows for that line. */
	resultLine?: number;
	resultOnly?: MutableToolEvent;
	/** Later lines this entry absorbed: identical messages, or duplicate results. Each records what a window that no longer holds this entry shows for it. */
	folded?: Array<{ line: number; resultOnly?: MutableToolEvent }>;
	/** User only: parsed before any assistant reply, so it stays hidden until the window omits records. */
	hidden?: boolean;
}

interface TranscriptParser {
	entries: ParserEntry[];
	byId: Map<string, ParserEntry>;
	/** Tools without a result yet, oldest first; the newest is the match when a result names no tool. */
	pending: ParserEntry[];
	pendingByName: Map<string, ParserEntry[]>;
	lineCount: number;
	assistantSeen: boolean;
	malformed: number;
	explicitTruncation: boolean;
}

function createParser(conversationStarted: boolean): TranscriptParser {
	return {
		entries: [],
		byId: new Map(),
		pending: [],
		pendingByName: new Map(),
		lineCount: 0,
		assistantSeen: conversationStarted,
		malformed: 0,
		explicitTruncation: false,
	};
}

function findTool(parser: TranscriptParser, toolCallId: string | undefined, name: string | undefined): ParserEntry | undefined {
	if (toolCallId) return parser.byId.get(toolCallId);
	if (name === undefined) return parser.pending.at(-1);
	return parser.pendingByName.get(name)?.at(-1);
}

function pushTool(parser: TranscriptParser, line: number, event: MutableToolEvent): ParserEntry {
	const entry: ParserEntry = { line, event };
	parser.entries.push(entry);
	if (event.toolCallId) parser.byId.set(event.toolCallId, entry);
	parser.pending.push(entry);
	const byName = parser.pendingByName.get(event.name) ?? [];
	byName.push(entry);
	parser.pendingByName.set(event.name, byName);
	return entry;
}

function forgetPending(parser: TranscriptParser, entry: ParserEntry): void {
	const name = (entry.event as MutableToolEvent).name;
	const at = parser.pending.indexOf(entry);
	if (at >= 0) parser.pending.splice(at, 1);
	const byName = parser.pendingByName.get(name);
	if (!byName) return;
	const named = byName.indexOf(entry);
	if (named >= 0) byName.splice(named, 1);
	if (!byName.length) parser.pendingByName.delete(name);
}

function applyToolResult(tool: MutableToolEvent, failed: boolean, text: string | undefined, timestamp: number | undefined, outputTruncated: boolean): MutableToolEvent {
	tool.resultSeen = true;
	tool.status = failed ? "error" : "complete";
	if (timestamp !== undefined && tool.endedAt === undefined) tool.endedAt = timestamp;
	if (text && (!failed || tool.output === undefined)) {
		tool.output = clipMessage(text);
		tool.outputTruncated = outputTruncated || text.includes("… payload truncated") || text.includes("[Showing lines");
	}
	if (failed && text) tool.error = clipMessage(text.split(/\r?\n/).find((candidate) => candidate.trim()) ?? text);
	return tool;
}

function appendTextEvent(parser: TranscriptParser, line: number, kind: "assistant" | "user", text: string, metadata: { model?: string; timestamp?: number }, hidden = false): void {
	const clipped = clipMessage(text.trim());
	if (!clipped) return;
	const previous = parser.entries.at(-1);
	if (previous?.event.kind === kind && previous.event.text === clipped) {
		(previous.folded ??= []).push({ line });
		return;
	}
	parser.entries.push({ line, event: { kind, text: clipped, ...metadata }, ...(hidden ? { hidden: true } : {}) });
}

function feedLines(parser: TranscriptParser, lines: string[], firstLine: number): void {
	for (const [index, line] of lines.entries()) {
		if (!line.trim()) continue;
		const lineIndex = firstLine + index;
		let record: Record<string, unknown> | undefined;
		try {
			record = objectValue(JSON.parse(line));
		} catch {
			parser.malformed++;
			continue;
		}
		if (!record) {
			parser.malformed++;
			continue;
		}

		const recordType = stringValue(record.recordType);
		const timestamp = numberValue(record.ts);
		if (recordType === "truncated") {
			parser.explicitTruncation = true;
			continue;
		}
		if (recordType === "tool_start") {
			const toolCallId = stringValue(record.toolCallId);
			pushTool(parser, lineIndex, {
				kind: "tool",
				...(toolCallId ? { toolCallId } : {}),
				name: stringValue(record.toolName) ?? "tool",
				...(stringValue(record.argsPreview) ? { args: stringValue(record.argsPreview) } : {}),
				...(stringValue(record.argsPayload) ? { argsPayload: stringValue(record.argsPayload) } : {}),
				status: "running",
				...(timestamp !== undefined ? { timestamp, startedAt: timestamp } : {}),
			});
			continue;
		}
		if (recordType === "tool_end") {
			const entry = findTool(parser, stringValue(record.toolCallId), stringValue(record.toolName));
			if (!entry) continue;
			const tool = entry.event as MutableToolEvent;
			if (!tool.resultSeen) tool.status = record.isError === true ? "error" : "complete";
			if (timestamp !== undefined && tool.endedAt === undefined) tool.endedAt = timestamp;
			entry.safe = undefined;
			continue;
		}
		if (recordType === "stderr") {
			const text = stringValue(record.text);
			if (text) parser.entries.push({ line: lineIndex, event: { kind: "notice", text: clipMessage(text), tone: "error", ...(timestamp !== undefined ? { timestamp } : {}) } });
			continue;
		}
		if (recordType !== "message") continue;

		const message = objectValue(record.message);
		const role = stringValue(record.role) ?? stringValue(message?.role);
		const text = stringValue(record.text) ?? stringValue(message?.text) ?? stringValue(message?.content);
		if (role === "toolResult" || role === "tool_result") {
			const toolCallId = stringValue(record.toolCallId) ?? stringValue(message?.toolCallId);
			const name = stringValue(record.toolName) ?? stringValue(message?.toolName) ?? "tool";
			const failed = record.isError === true || message?.isError === true;
			const outputTruncated = record.outputTruncated === true;
			// What a window that no longer holds this result's start shows for this line.
			const alone = applyToolResult({ kind: "tool", ...(toolCallId ? { toolCallId } : {}), name, status: failed ? "error" : "complete", ...(timestamp !== undefined ? { timestamp } : {}) }, failed, text, timestamp, outputTruncated);
			let entry = findTool(parser, toolCallId, name);
			if (entry?.event.kind === "tool" && (entry.event as MutableToolEvent).resultSeen) {
				(entry.folded ??= []).push({ line: lineIndex, resultOnly: alone });
				continue;
			}
			if (!entry) entry = pushTool(parser, lineIndex, { kind: "tool", ...(toolCallId ? { toolCallId } : {}), name, status: failed ? "error" : "complete", ...(timestamp !== undefined ? { timestamp } : {}) });
			applyToolResult(entry.event as MutableToolEvent, failed, text, timestamp, outputTruncated);
			forgetPending(parser, entry);
			entry.safe = undefined;
			entry.resultLine = lineIndex;
			entry.resultOnly = alone;
			continue;
		}
		if (role === "assistant") {
			parser.assistantSeen = true;
			// The transcript writer records the assistant message's provider-local id, which can itself contain a slash.
			const rawModel = stringValue(record.model) ?? stringValue(message?.model);
			const provider = stringValue(message?.provider);
			const model = rawModel && provider ? `${provider}/${rawModel}` : rawModel;
			if (text) appendTextEvent(parser, lineIndex, "assistant", text, {
				...(model ? { model } : {}),
				...(timestamp !== undefined ? { timestamp } : {}),
			});
			continue;
		}
		if (role === "user" && text) {
			appendTextEvent(parser, lineIndex, "user", text, timestamp !== undefined ? { timestamp } : {}, !parser.assistantSeen);
		}
	}
	parser.lineCount = firstLine + lines.length;
}

/** Entries a read of the last `maxRecords` lines shows: a supervisor message before any assistant reply only appears once records were omitted. */
function visibleEntries(parser: TranscriptParser, recordsOmitted: boolean): ParserEntry[] {
	return recordsOmitted ? parser.entries : parser.entries.filter((entry) => !entry.hidden);
}

/**
 * Drops entries whose line sits before `windowStart`. A from-scratch parse of the window still
 * shows, at its own line, a result whose start left it and the first line an entry absorbed
 * (an identical message or a duplicate result), so those stay behind when the head leaves.
 */
function trimWindow(parser: TranscriptParser, windowStart: number): void {
	if (windowStart <= 0) return;
	let drop = 0;
	while (drop < parser.entries.length && parser.entries[drop]!.line < windowStart) drop++;
	if (drop === 0) return;
	const dropped = parser.entries.splice(0, drop);
	for (const entry of dropped) {
		let kept: ParserEntry | undefined;
		if (entry.event.kind === "tool") {
			if (entry.event.toolCallId && parser.byId.get(entry.event.toolCallId) === entry) parser.byId.delete(entry.event.toolCallId);
			forgetPending(parser, entry);
			if (entry.resultOnly && entry.resultLine !== undefined && entry.resultLine >= windowStart) {
				// Later duplicate results fold into the result alone, exactly as they folded into the full tool.
				const folded = entry.folded?.filter((absorbed) => absorbed.line >= windowStart);
				kept = { line: entry.resultLine, event: entry.resultOnly, ...(folded?.length ? { folded } : {}) };
			}
		}
		if (!kept && entry.folded) kept = revivedFrom(entry, entry.folded, entry.folded.findIndex((absorbed) => absorbed.line >= windowStart));
		if (kept) insertRevived(parser, kept);
	}
}

/** The entry a window that no longer holds `entry` shows for the first of these absorbed lines: a duplicate result stands alone, an identical message repeats `entry`. */
function revivedFrom(entry: ParserEntry, folded: Array<{ line: number; resultOnly?: MutableToolEvent }> | undefined, first: number): ParserEntry | undefined {
	const absorbed = folded?.[first];
	if (!absorbed) return undefined;
	const rest = folded.slice(first + 1);
	return absorbed.resultOnly
		? { line: absorbed.line, event: absorbed.resultOnly, ...(rest.length ? { folded: rest } : {}) }
		: { line: absorbed.line, event: entry.event, safe: entry.safe, ...(entry.hidden ? { hidden: true } : {}), ...(rest.length ? { folded: rest } : {}) };
}

/** Places a revived entry at its line. Identical messages the entry before it absorbed past this line would have folded into the revived one, or stood alone, in a read of this window; duplicate results still match their tool by id and stay. */
function insertRevived(parser: TranscriptParser, kept: ParserEntry): void {
	let at = 0;
	while (at < parser.entries.length && parser.entries[at]!.line < kept.line) at++;
	const before = parser.entries[at - 1];
	const folded = before?.folded;
	if (before && folded) {
		const moved = folded.filter((absorbed) => !absorbed.resultOnly && absorbed.line > kept.line);
		if (moved.length) {
			const staying = folded.filter((absorbed) => absorbed.resultOnly || absorbed.line < kept.line);
			before.folded = staying.length ? staying : undefined;
			insertRevived(parser, revivedFrom(before, moved, 0)!);
		}
	}
	parser.entries.splice(at, 0, kept);
	const id = kept.event.kind === "tool" ? kept.event.toolCallId : undefined;
	const owner = id ? parser.byId.get(id) : undefined;
	// An older revived result must not take the id over from a later start that already holds it.
	if (id && (!owner || owner.line < kept.line)) parser.byId.set(id, kept);
}

interface ReaderState {
	resolvedPath: string;
	ino: bigint;
	dev: bigint;
	mtimeNs: bigint;
	ctimeNs: bigint;
	offset: number;
	/** The bytes just before `offset`, compared on every change so an in-place rewrite is read whole. */
	anchor: Buffer;
	/** The consumed region ends in a complete record whose newline has not landed yet. */
	awaitingNewline: boolean;
	bytesSkipped: boolean;
	readWarning: string | undefined;
	parser: TranscriptParser;
}

const ANCHOR_BYTES = 256;

function stillContiguous(fd: number, state: ReaderState): boolean {
	if (state.anchor.length === 0) return true;
	const found = Buffer.alloc(state.anchor.length);
	try {
		return fs.readSync(fd, found, 0, found.length, state.offset - found.length) === found.length && found.equals(state.anchor);
	} catch {
		return false;
	}
}

export class FleetTranscriptReader {
	readonly path: string;
	private readonly options: FleetTranscriptReadOptions;
	private state: ReaderState | undefined;

	constructor(filePath: string, options: FleetTranscriptReadOptions) {
		this.path = filePath;
		this.options = options;
	}

	/** Reads the whole tail on first use, then only the bytes appended since; a truncated or replaced file is read whole again. */
	read(): FleetTranscript {
		const validated = validateTranscriptPath(this.path, this.options.trustedRoots, this.options.trustedFiles, this.options.trustedFileRoot);
		if (!validated.resolvedPath) {
			this.state = undefined;
			return { path: this.path, events: [], truncated: false, readFailed: true, ...(validated.warning ? { warning: safeDisplayText(validated.warning) } : {}) };
		}
		const maxRecords = Math.max(1, this.options.maxRecords ?? DEFAULT_MAX_RECORDS);
		const maxBytes = Math.max(1024, this.options.maxBytes ?? DEFAULT_MAX_BYTES);
		let fd: number | undefined;
		try {
			const noFollow = typeof fs.constants.O_NOFOLLOW === "number" ? fs.constants.O_NOFOLLOW : 0;
			fd = fs.openSync(validated.resolvedPath, fs.constants.O_RDONLY | noFollow);
			const stat = fs.fstatSync(fd, { bigint: true });
			if (!stat.isFile()) {
				this.state = undefined;
				return { path: this.path, events: [], truncated: false, readFailed: true, warning: `Transcript path is not a file: ${validated.resolvedPath}` };
			}
			let state = this.state;
			const size = Number(stat.size);
			// A replaced, truncated, or in-place rewritten file (its consumed bytes no longer match) is read whole again.
			if (!state
				|| state.resolvedPath !== validated.resolvedPath || state.ino !== stat.ino || state.dev !== stat.dev || size < state.offset
				|| ((size !== state.offset || stat.mtimeNs !== state.mtimeNs || stat.ctimeNs !== state.ctimeNs) && !stillContiguous(fd, state))) {
				state = this.state = { resolvedPath: validated.resolvedPath, ino: stat.ino, dev: stat.dev, mtimeNs: stat.mtimeNs, ctimeNs: stat.ctimeNs, offset: 0, anchor: Buffer.alloc(0), awaitingNewline: false, bytesSkipped: false, readWarning: undefined, parser: createParser(false) };
			}
			state.mtimeNs = stat.mtimeNs;
			state.ctimeNs = stat.ctimeNs;
			state.readWarning = undefined;
			if (size > state.offset) {
				const readStart = Math.max(state.offset, size - maxBytes);
				const previousOffset = state.offset;
				if (readStart > state.offset) state.bytesSkipped = true;
				const buffer = Buffer.alloc(size - readStart);
				const bytesRead = fs.readSync(fd, buffer, 0, buffer.length, readStart);
				let data = buffer.subarray(0, bytesRead);
				let dataStart = readStart;
				if (state.awaitingNewline && data[0] === 0x0a) {
					data = data.subarray(1);
					dataStart += 1;
				}
				const { lines, consumed } = completeLines(data, readStart > state.offset);
				const parser = state.parser;
				// Match new lines against exactly what a read of the window would hold: trim to this
				// round's final window first, and never parse lines that already sit outside it.
				const windowStart = parser.lineCount + lines.length - maxRecords;
				trimWindow(parser, windowStart);
				if (state.bytesSkipped || windowStart > 0) parser.assistantSeen = true;
				const outside = Math.max(0, lines.length - maxRecords);
				feedLines(parser, lines.slice(outside), parser.lineCount + outside);
				state.offset = dataStart + consumed;
				state.awaitingNewline = consumed > 0 && data[consumed - 1] !== 0x0a;
				const anchorFrom = Math.max(readStart, state.offset - ANCHOR_BYTES);
				const tail = buffer.subarray(anchorFrom - readStart, state.offset - readStart);
				state.anchor = anchorFrom === readStart && readStart === previousOffset && tail.length < ANCHOR_BYTES
					? Buffer.concat([state.anchor, tail]).subarray(-ANCHOR_BYTES)
					: Buffer.from(tail);
			}
			return this.snapshot(state, maxRecords);
		} catch (error) {
			if (!this.state) return { path: this.path, events: [], truncated: false, readFailed: true, warning: `Transcript could not be read: ${errorMessage(error)}` };
			this.state.readWarning = `Transcript could not be read: ${errorMessage(error)}`;
			return this.snapshot(this.state, maxRecords);
		} finally {
			if (fd !== undefined) fs.closeSync(fd);
		}
	}

	private snapshot(state: ReaderState, maxRecords: number): FleetTranscript {
		const malformed = state.parser.malformed;
		const warnings = [
			state.readWarning,
			malformed > 0 ? `Skipped ${malformed} malformed transcript record${malformed === 1 ? "" : "s"}.` : undefined,
		].filter((value): value is string => Boolean(value));
		const recordsOmitted = state.bytesSkipped || state.parser.lineCount > maxRecords;
		return {
			path: this.path,
			events: visibleEntries(state.parser, recordsOmitted).map((entry) => entry.safe ??= safeTranscriptEvent(entry.event)),
			truncated: recordsOmitted || state.parser.explicitTruncation,
			...(state.readWarning ? { readFailed: true as const } : {}),
			...(warnings.length ? { warning: safeDisplayText(warnings.join(" ")) } : {}),
		};
	}
}

export function readFleetTranscript(filePath: string, options: FleetTranscriptReadOptions): FleetTranscript {
	return new FleetTranscriptReader(filePath, options).read();
}
