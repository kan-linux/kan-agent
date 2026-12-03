/**
 * Host capability gate: weak machines must not silently enter multi-minute CPU inference.
 */

import { describe, expect, it } from "vitest";
import {
	cpuInferenceBudget,
	formatHostInfo,
	type HostInfo,
	MIN_CPU_INFERENCE_CORES,
	MIN_CPU_INFERENCE_MEM_BYTES,
} from "../src/host.ts";

function host(overrides: Partial<HostInfo>): HostInfo {
	return {
		cpuModel: "Test CPU",
		cores: 8,
		flags: ["avx2", "avx512f"],
		memTotalBytes: 16 * 1024 * 1024 * 1024,
		gpus: [],
		...overrides,
	};
}

describe("cpuInferenceBudget", () => {
	it("accepts a modern 16GiB machine with AVX2", () => {
		expect(cpuInferenceBudget(host({}))).toEqual({ ok: true });
	});

	it("rejects memory below 8GiB", () => {
		const result = cpuInferenceBudget(host({ memTotalBytes: MIN_CPU_INFERENCE_MEM_BYTES - 1 }));
		expect(result.ok).toBe(false);
		if (!result.ok) expect(result.reason).toMatch(/memory/);
	});

	it("rejects fewer than 4 logical CPUs", () => {
		const result = cpuInferenceBudget(host({ cores: MIN_CPU_INFERENCE_CORES - 1 }));
		expect(result.ok).toBe(false);
		if (!result.ok) expect(result.reason).toMatch(/logical CPUs/);
	});

	it("rejects a CPU without AVX2 when flags are known", () => {
		const result = cpuInferenceBudget(host({ flags: ["sse4_2", "avx", "avx512f"] }));
		expect(result.ok).toBe(false);
		if (!result.ok) expect(result.reason).toMatch(/AVX2/);
	});

	it("rejects a CPU without AVX-512 when flags are known", () => {
		const result = cpuInferenceBudget(host({ flags: ["avx2", "avx"] }));
		expect(result.ok).toBe(false);
		if (!result.ok) expect(result.reason).toMatch(/AVX-512/);
	});

	it("does not require SIMD flags when /proc/cpuinfo is unavailable", () => {
		expect(cpuInferenceBudget(host({ flags: [] }))).toEqual({ ok: true });
	});
});

describe("formatHostInfo", () => {
	it("prints CPU, SIMD, memory, and GPU lines", () => {
		const text = formatHostInfo(
			host({
				cpuModel: "Intel(R) Core(TM) i7-8565U",
				cores: 8,
				flags: ["avx2", "avx"],
				gpus: ["card0 i915 8086:3E92"],
			}),
		);
		expect(text).toMatch(/host CPU: Intel/);
		expect(text).toMatch(/host CPU SIMD: AVX2=yes AVX-512=no/);
		expect(text).toMatch(/host memory: 16GiB total/);
		expect(text).toMatch(/host GPU: card0 i915/);
	});

	it("marks AVX-512 when present and flags unknown when cpuinfo is missing", () => {
		expect(formatHostInfo(host({ flags: ["avx2", "avx512f"] }))).toMatch(/AVX2=yes AVX-512=yes/);
		expect(formatHostInfo(host({ flags: [] }))).toMatch(/unknown/);
	});
});
