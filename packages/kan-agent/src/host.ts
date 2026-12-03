/**
 * Host capability probe for kan-agent startup (HLD §4.1: fail fast with a readable reason).
 * Local 4B-class inference needs roughly 8GiB RAM and a modern multi-core CPU; weaker
 * machines technically run but the first token is so slow the product looks broken.
 */

import { readdirSync, readFileSync } from "node:fs";
import { cpus, totalmem } from "node:os";

/**
 * Minimum totals for CPU-only inference of the shipped Gemma4-e4b model.
 * AVX-512 is required: the managed llama-server is built with GGML_NATIVE=ON and
 * takes an illegal instruction in ggml_cpu_init on CPUs without it.
 */
export const MIN_CPU_INFERENCE_MEM_BYTES = 8 * 1024 * 1024 * 1024;
export const MIN_CPU_INFERENCE_CORES = 4;

export interface HostInfo {
	cpuModel: string;
	/** Online logical CPUs (os.cpus().length). */
	cores: number;
	/** CPUID flags from /proc/cpuinfo, empty when unavailable (non-Linux). */
	flags: string[];
	memTotalBytes: number;
	gpus: string[];
}

/** Snapshot of CPU / memory / GPU as the OS reports them. */
export function readHostInfo(): HostInfo {
	const cpuList = cpus();
	return {
		cpuModel: cpuList[0]?.model.trim() || "unknown",
		cores: cpuList.length,
		flags: readCpuFlags(),
		memTotalBytes: totalmem(),
		gpus: readGpuNames(),
	};
}

/** Whether this box can serve CPU-only inference without multi-minute first tokens. */
export function cpuInferenceBudget(info: HostInfo): { ok: true } | { ok: false; reason: string } {
	if (info.memTotalBytes < MIN_CPU_INFERENCE_MEM_BYTES) {
		return {
			ok: false,
			reason: `memory ${formatBytes(info.memTotalBytes)} is below ${formatBytes(MIN_CPU_INFERENCE_MEM_BYTES)}`,
		};
	}
	if (info.cores < MIN_CPU_INFERENCE_CORES) {
		return { ok: false, reason: `only ${info.cores} logical CPUs, need at least ${MIN_CPU_INFERENCE_CORES}` };
	}
	if (info.flags.length > 0 && !info.flags.includes("avx2")) {
		return { ok: false, reason: "CPU lacks AVX2" };
	}
	if (info.flags.length > 0 && !info.flags.includes("avx512f")) {
		return { ok: false, reason: "CPU lacks AVX-512" };
	}
	return { ok: true };
}

/**
 * Multi-line stderr block: one host fact per line. SIMD support is shown explicitly
 * (AVX2 and AVX-512 are required for CPU inference with the native-built engine).
 */
export function formatHostInfo(info: HostInfo): string {
	const gpus = info.gpus.length > 0 ? info.gpus.join(", ") : "none";
	const simd = formatSimdSupport(info.flags);
	return [
		`[kan-agent] host CPU: ${info.cpuModel} (${info.cores} logical CPUs)`,
		`[kan-agent] host CPU SIMD: ${simd}`,
		`[kan-agent] host memory: ${formatBytes(info.memTotalBytes)} total`,
		`[kan-agent] host GPU: ${gpus}`,
	].join("\n");
}

function formatSimdSupport(flags: string[]): string {
	if (flags.length === 0) return "unknown (/proc/cpuinfo unavailable)";
	const has = (name: string) => flags.includes(name);
	return [`AVX2=${has("avx2") ? "yes" : "no"}`, `AVX-512=${has("avx512f") ? "yes" : "no"}`].join(" ");
}

function formatBytes(bytes: number): string {
	const gib = bytes / (1024 * 1024 * 1024);
	return `${gib % 1 === 0 ? gib : gib.toFixed(1)}GiB`;
}

function readCpuFlags(): string[] {
	try {
		const text = readFileSync("/proc/cpuinfo", "utf8");
		const line = text.split("\n").find((l) => l.startsWith("flags") || l.startsWith("Features"));
		if (!line) return [];
		const parts = line.split(":");
		return (parts[1] ?? "").trim().split(/\s+/).filter(Boolean);
	} catch {
		return [];
	}
}

function readGpuNames(): string[] {
	try {
		const names = readdirSync("/sys/class/drm")
			.filter((n) => /^card\d+$/.test(n))
			.map((n) => gpuName(n))
			.filter((n): n is string => n !== undefined);
		return names;
	} catch {
		return [];
	}
}

function gpuName(card: string): string | undefined {
	try {
		const uevent = readFileSync(`/sys/class/drm/${card}/device/uevent`, "utf8");
		const driver = /^DRIVER=(.+)$/m.exec(uevent)?.[1];
		const pci = /^PCI_ID=(.+)$/m.exec(uevent)?.[1];
		return [card, driver, pci].filter(Boolean).join(" ");
	} catch {
		return card;
	}
}
