import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";

const unitDir = path.resolve(import.meta.dirname, "../test/unit");
const slowMarkers = [
	"child_process",
	"mock-pi",
	"node-command",
	"child-session-factory",
	"run-child-session",
	"session-lease-child",
	"killable-workflow-host",
	"foreign-workflow-steer-host",
	"watchdog-stable-host-loader",
	"result-publication-capacity-preload",
	"native-peer-loader",
	"runner-peer-loader",
	"runner-peer-preload",
	"async-execution-fixture",
	"single-execution-fixture",
	"async-retention-discovery-worker",
];
const slowFiles = new Set([
	"agent-choice-errors.test.ts",
	"async-execution.test.ts",
	"async-interrupt-action.test.ts",
	"async-retention.test.ts",
	"child-commands.test.ts",
	"child-prompt-sections.test.ts",
	"claude-code-adapter.test.ts",
	"claude-code-dispatch.test.ts",
	"command-action.test.ts",
	"compaction-interruption.test.ts",
	"control-channel.test.ts",
	"cursor-agent-adapter.test.ts",
	"fork-tool-declarations.test.ts",
	"global-npm-root.test.ts",
	"herdr-core-placement.test.ts",
	"herdr-core-remote-placement.test.ts",
	"herdr-local-placement.test.ts",
	"native-supervisor-channel.test.ts",
	"nested-control.test.ts",
	"placed-resume.test.ts",
	"rare-tools.test.ts",
	"rex-pane-host.test.ts",
	"rex-ssh-machine.test.ts",
	"runner-http-dispatcher.test.ts",
	"scheduled-runs.test.ts",
	"watchdog-runtime.test.ts",
	"workflow-resume-hint.test.ts",
]);
const propertiesDir = path.join(unitDir, "properties");
const files = readdirSync(unitDir, { withFileTypes: true })
	.filter((entry) => entry.isFile() && entry.name.endsWith(".test.ts"))
	.map((entry) => entry.name)
	.filter((name) => {
		if (slowFiles.has(name)) return false;
		const source = readFileSync(path.join(unitDir, name), "utf8");
		return !slowMarkers.some((marker) => source.includes(marker));
	})
	.map((name) => `test/unit/${name}`)
	.concat(
		readdirSync(propertiesDir, { withFileTypes: true })
			.filter((entry) => entry.isFile() && entry.name.endsWith(".test.ts"))
			.map((entry) => `test/unit/properties/${entry.name}`),
	);
process.stdout.write(files.join(" "));
