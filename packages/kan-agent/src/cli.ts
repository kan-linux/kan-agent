#!/usr/bin/env node
/**
 * Kan-Agent CLI entry: pi's `main()` with the Kan-Agent tool/permission layer injected.
 *
 * Product shape (HLD §4.1: 一条命令开箱即用): a request runs as a one-shot headless job —
 * `kan-agent "帮我安装go"` — and prints its report. pi's coding TUI is not part of the surface:
 * kan-agent installs system components and (later) troubleshoots them; it is not a coding
 * assistant. A bare `kan-agent` prints usage. Multi-turn conversation, when UC6 needs it, gets
 * its own minimal session — not pi's interactive mode.
 *
 * Before pi starts, the managed llama-server runtime is brought up (HLD §4.3) and the agent
 * dir's models.json is pointed at it, so no environment setup is needed. Own flags:
 *   --no-llm              do not manage llama-server; use the agent dir's models.json as-is
 *   --enable-gpu on|off   GPU/Vulkan offload for llama-server; default off (CPU only)
 */

import { cpSync, existsSync, mkdirSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { getAgentDir, type InlineExtension, type MainOptions, main } from "@earendil-works/pi-coding-agent";
import kanAgentExtension from "./extension.ts";
import { cpuInferenceBudget, formatHostInfo, readHostInfo } from "./host.ts";
import { ensureLlm, llamaServerLogPath, seedModelsJson } from "./llm.ts";

// Proxy handling before any fetch: bun's fetch honors proxy env natively, node's ignores it
// unless NODE_USE_ENV_PROXY is set (no-op on older node). And the managed llama-server lives on
// 127.0.0.1, which must never be routed through a proxy — force it into no_proxy either way.
process.env.NODE_USE_ENV_PROXY ??= "1";
for (const key of ["no_proxy", "NO_PROXY"] as const) {
	const current = process.env[key] ?? "";
	if (!/(^|,)\s*(127\.0\.0\.1|localhost)\s*(,|$)/.test(current)) {
		process.env[key] = current ? `${current},127.0.0.1,localhost` : "127.0.0.1,localhost";
	}
}

const extensionFactories: InlineExtension[] = [{ name: "kan-agent", factory: kanAgentExtension, builtin: true }];

/** Flags kan-agent handles itself; stripped so pi's parser never sees them. */
function takeOwnFlags(argv: string[]): { args: string[]; noLlm: boolean; enableGpu: boolean } {
	const args: string[] = [];
	let noLlm = false;
	let enableGpu = false;
	for (let i = 0; i < argv.length; i++) {
		const arg = argv[i];
		if (arg === "--no-llm") {
			noLlm = true;
			continue;
		}
		if (arg === "--enable-gpu") {
			const value = argv[i + 1];
			if (value === "on") {
				enableGpu = true;
			} else if (value === "off") {
				enableGpu = false;
			} else {
				console.error(
					`[kan-agent] --enable-gpu expects on|off (got ${value === undefined ? "nothing" : JSON.stringify(value)})`,
				);
				process.exit(1);
			}
			i++;
			continue;
		}
		args.push(arg);
	}
	return { args, noLlm, enableGpu };
}

/**
 * One-time adopt of the pi-layout agent dir when the product home is ~/.kan-agent.
 * Copies only when the new dir is absent so a later manual copy is never overwritten.
 */
function migrateLegacyAgentDir(agentDir: string): void {
	const legacy = join(homedir(), ".pi", "agent");
	if (agentDir === legacy || existsSync(agentDir) || !existsSync(legacy)) return;
	mkdirSync(agentDir, { recursive: true });
	cpSync(legacy, agentDir, { recursive: true });
}

/** Help and listing runs must not load a multi-gigabyte model. */
function wantsModel(args: string[]): boolean {
	const quiet = new Set(["-h", "--help", "--version", "-v", "--list-models"]);
	return !args.some((a) => quiet.has(a));
}

function usage(): void {
	console.log(`Usage: kan-agent "<request>"     one-shot: install/upgrade/rollback system components
       kan-agent -p "<request>"   synonym of the above

Examples:
  sudo kan-agent "帮我安装go"
  sudo kan-agent "帮我升级go"
  sudo kan-agent "install go"

Options:
  --enable-gpu on|off  use GPU (Vulkan) for inference; default off (CPU only)
  --list-models list the models available to this run
  --help, -h    show this help
  --version, -v show version`);
}

/** The kan-agent version: the release tree's config/VERSION, else the source package.json. */
function version(): string {
	const here = dirname(fileURLToPath(import.meta.url));
	for (const candidate of [
		join(dirname(process.execPath), "config", "VERSION"),
		join(here, "..", "config", "VERSION"),
	]) {
		if (existsSync(candidate)) return readFileSync(candidate, "utf8").trim();
	}
	try {
		const pkg = JSON.parse(readFileSync(join(here, "..", "package.json"), "utf8")) as { version?: string };
		if (pkg.version) return pkg.version;
	} catch {
		// fall through
	}
	return "development";
}

const { args, noLlm, enableGpu } = takeOwnFlags(process.argv.slice(2));

if (args.length === 0) {
	usage();
	process.exit(0);
}

// kan-agent owns its help and version: pi's are the coding assistant's (wrong product identity).
if (args.length === 1 && (args[0] === "-h" || args[0] === "--help")) {
	usage();
	process.exit(0);
}
if (args.length === 1 && (args[0] === "--version" || args[0] === "-v")) {
	console.log(`kan-agent ${version()}`);
	process.exit(0);
}

// One-shot product shape: a request runs headless. pi's coding TUI is not reachable from here.
// The injected -p is also argv[0], so pi's subcommand words ("install go") become message text
// instead of colliding with pi's extension commands.
const hasRequest = args.some((a) => a === "--" || !a.startsWith("-"));
if (hasRequest && !args.includes("-p") && !args.includes("--print")) {
	args.unshift("-p");
}

if (!noLlm && process.env.KAN_AGENT_NO_AUTO_LLM !== "1" && wantsModel(args)) {
	const agentDir = getAgentDir();
	migrateLegacyAgentDir(agentDir);
	const host = readHostInfo();
	console.error(formatHostInfo(host));
	if (!enableGpu) {
		const budget = cpuInferenceBudget(host);
		if (!budget.ok) {
			console.error(
				`[kan-agent] machine too slow for CPU inference: ${budget.reason}. ` +
					"Needs >= 8GiB RAM, >= 4 logical CPUs, and AVX2 (AVX-512 is optional and not required). " +
					"Use --enable-gpu on, or a stronger machine.",
			);
			process.exit(1);
		}
	}
	try {
		const llm = await ensureLlm({ logPath: llamaServerLogPath(agentDir), enableGpu });
		seedModelsJson(llm.baseUrl, agentDir);
		console.error(`[kan-agent] model: ${llm.modelPath}${enableGpu ? " (GPU)" : " (CPU)"}`);
		if (!enableGpu) {
			console.error(
				"[kan-agent] CPU inference: the first token may take minutes on a slow CPU (long prompt prefill)",
			);
		}
	} catch (e) {
		// A request without a usable model is a dead end: fail here with the fix spelled out,
		// not deeper in a confusing "no models available". Use --no-llm for a custom models.json.
		console.error(`[kan-agent] ${(e as Error).message}`);
		process.exit(1);
	}
}

const options: MainOptions = {
	extensionFactories,
	// Local llama-server prefill on a weak CPU can take many minutes before the first
	// streamed byte. The default HTTP idle timeout would abort that request mid-prefill.
	httpIdleTimeoutMs: 0,
};
await main(args, options);
// One-shot product shape: after the report, leave the shell. Remaining handles
// (signal handlers for the managed llama-server) would otherwise keep Node alive.
process.exit(process.exitCode ?? 0);
