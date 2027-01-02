import assert from "node:assert/strict";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { describe, it } from "node:test";
import {
	DefaultPackageManager,
	DefaultResourceLoader,
	ModelRuntime,
	SessionManager,
	SettingsManager,
	createAgentSession,
} from "@earendil-works/pi-coding-agent";
import {
	createDefaultChildSessionFactory,
	isUiOnlyAmbientExtension,
	type ChildSessionLaunch,
	type PiCodingAgentModule,
} from "../../src/runs/shared/child-session.ts";

function makeTempWorkspace() {
	const root = fs.mkdtempSync(path.join(os.tmpdir(), "pi-headless-ambient-"));
	const agentDir = path.join(root, "agent");
	const cwd = path.join(root, "project");
	const markersDir = path.join(root, "markers");
	fs.mkdirSync(path.join(agentDir, "extensions"), { recursive: true });
	fs.mkdirSync(cwd, { recursive: true });
	fs.mkdirSync(markersDir, { recursive: true });
	return { root, agentDir, cwd, markersDir };
}

function writeMarkerExtension(filePath: string, markerFile: string): void {
	fs.mkdirSync(path.dirname(filePath), { recursive: true });
	fs.writeFileSync(
		filePath,
		`import fs from "node:fs";\nfs.writeFileSync(${JSON.stringify(markerFile)}, "loaded");\nexport default function () {}\n`,
	);
}

describe("headless ambient extension filtering", () => {
	it("identifies UI-only ambient extension packages without matching core, custom, or builtin entries", () => {
		const { root } = makeTempWorkspace();
		try {
			const tuiEntry = path.join(root, "tui", "extensions", "claude-code-tui.ts");
			fs.mkdirSync(path.dirname(tuiEntry), { recursive: true });
			fs.writeFileSync(path.join(root, "tui", "package.json"), JSON.stringify({ name: "@georgedong32/pi-claude-code-tui" }));
			fs.writeFileSync(tuiEntry, "export default () => {};\n");

			const rexDir = path.join(root, "pi-rex-inspector");
			const rexEntry = path.join(rexDir, "index.ts");
			fs.mkdirSync(rexDir, { recursive: true });
			fs.writeFileSync(path.join(rexDir, "package.json"), JSON.stringify({ name: "pi-rex-inspector" }));
			fs.writeFileSync(rexEntry, "export default () => {};\n");
			const rexLink = path.join(root, "rex-subagents-inspector.ts");
			fs.symlinkSync(rexEntry, rexLink);

			const coreEntry = path.join(root, "core", "extensions", "index.ts");
			fs.mkdirSync(path.dirname(coreEntry), { recursive: true });
			fs.writeFileSync(path.join(root, "core", "package.json"), JSON.stringify({ name: "@georgedong32/pi-claude-code-core" }));
			fs.writeFileSync(coreEntry, "export default () => {};\n");

			const customEntry = path.join(root, "custom", "tool.ts");
			fs.mkdirSync(path.dirname(customEntry), { recursive: true });
			fs.writeFileSync(customEntry, "export default () => {};\n");

			assert.equal(isUiOnlyAmbientExtension(tuiEntry), true);
			assert.equal(isUiOnlyAmbientExtension(rexLink), true);
			assert.equal(isUiOnlyAmbientExtension(coreEntry), false);
			assert.equal(isUiOnlyAmbientExtension(customEntry), false);
			assert.equal(isUiOnlyAmbientExtension("builtin:mcp"), false);
			assert.equal(isUiOnlyAmbientExtension(path.join(root, "missing-symlink.ts")), false);
		} finally {
			fs.rmSync(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
		}
	});

	it("skips UI-only ambient extensions before jiti import while keeping core, custom, explicit, and required extensions", async () => {
		const { root, agentDir, cwd, markersDir } = makeTempWorkspace();
		const previousAgentDir = process.env.PI_CODING_AGENT_DIR;
		process.env.PI_CODING_AGENT_DIR = agentDir;
		try {
			const tuiDir = path.join(root, "pkg-tui");
			const tuiEntry = path.join(tuiDir, "extensions", "claude-code-tui.ts");
			const tuiMarker = path.join(markersDir, "tui.loaded");
			fs.mkdirSync(tuiDir, { recursive: true });
			fs.writeFileSync(
				path.join(tuiDir, "package.json"),
				JSON.stringify({ name: "@georgedong32/pi-claude-code-tui", pi: { extensions: ["./extensions"] } }),
			);
			writeMarkerExtension(tuiEntry, tuiMarker);

			const rexDir = path.join(root, "pkg-rex");
			const rexEntry = path.join(rexDir, "index.ts");
			const rexMarker = path.join(markersDir, "rex.loaded");
			fs.mkdirSync(rexDir, { recursive: true });
			fs.writeFileSync(
				path.join(rexDir, "package.json"),
				JSON.stringify({ name: "pi-rex-inspector", pi: { extensions: ["./index.ts"] } }),
			);
			writeMarkerExtension(rexEntry, rexMarker);
			fs.symlinkSync(rexEntry, path.join(agentDir, "extensions", "rex-subagents-inspector.ts"));

			const coreDir = path.join(root, "pkg-core");
			const coreEntry = path.join(coreDir, "extensions", "index.ts");
			const coreMarker = path.join(markersDir, "core.loaded");
			fs.mkdirSync(coreDir, { recursive: true });
			fs.writeFileSync(
				path.join(coreDir, "package.json"),
				JSON.stringify({ name: "@georgedong32/pi-claude-code-core", pi: { extensions: ["./extensions/index.ts"] } }),
			);
			writeMarkerExtension(coreEntry, coreMarker);

			const customEntry = path.join(agentDir, "extensions", "custom-provider.ts");
			const customMarker = path.join(markersDir, "custom.loaded");
			writeMarkerExtension(customEntry, customMarker);

			const requiredEntry = path.join(root, "required-policy.ts");
			const requiredMarker = path.join(markersDir, "required.loaded");
			writeMarkerExtension(requiredEntry, requiredMarker);

			fs.writeFileSync(
				path.join(agentDir, "settings.json"),
				JSON.stringify({ packages: [tuiDir, coreDir] }),
			);

			let loadedPaths: string[] = [];
			const pi = {
				ModelRuntime,
				SettingsManager,
				DefaultPackageManager,
				DefaultResourceLoader,
				SessionManager,
				createAgentSession: async (args: Parameters<typeof createAgentSession>[0]) => {
					loadedPaths = args.resourceLoader!.getExtensions().extensions.map((ext) => ext.resolvedPath);
					return createAgentSession(args);
				},
			} as unknown as PiCodingAgentModule;

			const sessionFile = path.join(root, "sessions", "child.jsonl");
			fs.mkdirSync(path.dirname(sessionFile), { recursive: true });
			const factory = createDefaultChildSessionFactory({ loadPiCodingAgent: async () => pi });
			const launch: ChildSessionLaunch = {
				cwd,
				storage: { kind: "file", sessionFile },
				extensionPaths: [fs.realpathSync(requiredEntry)],
				requiredExtensions: [{ id: "policy", path: fs.realpathSync(requiredEntry) }],
				ambientExtensions: true,
				hooks: [],
				noSkills: true,
				noContextFiles: true,
				runtime: {
					cwd,
					agent: "worker",
					childIndex: 0,
					fanoutChild: false,
					depth: 1,
					maxDepth: 1,
					inheritProjectContext: false,
					inheritGlobalContext: false,
					inheritSkills: false,
					fast: false,
				},
			};
			const child = await factory.create(launch);
			try {
				assert.equal(fs.existsSync(tuiMarker), false, "pi-claude-code-tui must not be jiti-imported");
				assert.equal(fs.existsSync(rexMarker), false, "pi-rex-inspector must not be jiti-imported");
				assert.equal(fs.existsSync(coreMarker), true, "pi-claude-code-core must still load");
				assert.equal(fs.existsSync(customMarker), true, "custom ambient extensions must still load");
				assert.equal(fs.existsSync(requiredMarker), true, "requiredExtensions must still load");
				assert.ok(!loadedPaths.some((p) => p.includes("claude-code-tui")));
				assert.ok(!loadedPaths.some((p) => p.includes("pkg-rex")));
				assert.ok(loadedPaths.some((p) => p.includes("pkg-core")));
				assert.ok(loadedPaths.some((p) => p.includes("custom-provider")));
				assert.ok(loadedPaths.some((p) => p.includes("required-policy")));
				assert.equal(child.sessionFile, sessionFile);
			} finally {
				await child.dispose();
				await factory.dispose();
			}
		} finally {
			if (previousAgentDir === undefined) delete process.env.PI_CODING_AGENT_DIR;
			else process.env.PI_CODING_AGENT_DIR = previousAgentDir;
			fs.rmSync(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
		}
	});

	it("still loads a UI-only extension when explicitly passed in extensionPaths", async () => {
		const { root, agentDir, cwd, markersDir } = makeTempWorkspace();
		const previousAgentDir = process.env.PI_CODING_AGENT_DIR;
		process.env.PI_CODING_AGENT_DIR = agentDir;
		try {
			const rexDir = path.join(root, "pkg-rex");
			const rexEntry = path.join(rexDir, "index.ts");
			const rexMarker = path.join(markersDir, "rex.loaded");
			fs.mkdirSync(rexDir, { recursive: true });
			fs.writeFileSync(
				path.join(rexDir, "package.json"),
				JSON.stringify({ name: "pi-rex-inspector", pi: { extensions: ["./index.ts"] } }),
			);
			writeMarkerExtension(rexEntry, rexMarker);
			fs.symlinkSync(rexEntry, path.join(agentDir, "extensions", "rex-subagents-inspector.ts"));
			fs.writeFileSync(path.join(agentDir, "settings.json"), JSON.stringify({ packages: [] }));

			const pi = {
				ModelRuntime,
				SettingsManager,
				DefaultPackageManager,
				DefaultResourceLoader,
				SessionManager,
				createAgentSession,
			} as unknown as PiCodingAgentModule;

			const factory = createDefaultChildSessionFactory({ loadPiCodingAgent: async () => pi });
			const child = await factory.create({
				cwd,
				storage: { kind: "memory" },
				extensionPaths: [fs.realpathSync(rexEntry)],
				ambientExtensions: true,
				hooks: [],
				noSkills: true,
				noContextFiles: true,
				runtime: {
					cwd,
					agent: "worker",
					childIndex: 0,
					fanoutChild: false,
					depth: 1,
					maxDepth: 1,
					inheritProjectContext: false,
					inheritGlobalContext: false,
					inheritSkills: false,
					fast: false,
				},
			});
			try {
				assert.equal(fs.existsSync(rexMarker), true, "explicit extensionPaths entry must still load");
			} finally {
				await child.dispose();
				await factory.dispose();
			}
		} finally {
			if (previousAgentDir === undefined) delete process.env.PI_CODING_AGENT_DIR;
			else process.env.PI_CODING_AGENT_DIR = previousAgentDir;
			fs.rmSync(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
		}
	});
});
