# Benchmarks

This directory contains the benchmarking suite for `@pgv/graph-core`, organized by subsystem (`layout/`, `model/`, `renderer/`, `search/`, and `utils/`).

The benchmarks use [Vitest](https://vitest.dev/) to measure the performance characteristics of hot paths and algorithms within the library.

## Usage

To run the benchmarks, execute the following command from the root directory:

```bash
pnpm run bench
```

## Writing New Benchmarks

When writing new benchmarks:
1. Create a new file in the appropriate `bench/` subdirectory, e.g., `bench/layout/my-feature.bench.ts`.
2. Import `bench` and `describe` from `vitest`.
3. Use the `bench` function to define what should be measured.

Example:

```typescript
import { bench, describe } from "vitest";
// Import code to benchmark

describe("My Feature Performance", () => {
  bench("should execute fast", () => {
    // Code to benchmark
  });
});
```

## Memory & Footprint Regression Gates

In addition to throughput microbenchmarks (`pnpm run bench`), the repository enforces deterministic memory and browser compositor footprint budgets in CI:

- **Headless Node.js model & layout memory budgets (`pnpm run test:memory`):** Runs `test/memory/verify-memory.mjs` with `--expose-gc` against the built `dist/` ESM artifacts, verifying retained JS heap ceilings and near-linear scaling across the demo blog sample call graph, a 241-node compound call graph, 1,000- and 3,000-node layered CFGs, and 100-step diff churn.
- **Browser GPU compositor, DOM, and JS heap E2E budgets (`pnpm run test:e2e`):** Runs `test/e2e/memory-footprint.spec.ts` and `test/e2e/compositing.spec.ts` via Playwright + Chrome DevTools Protocol (`LayerTree`, `Performance`, `HeapProfiler`), failing if compositor layer counts, estimated 3× DPR texture memory, DOM node counts, or post-`destroy()` heap/DOM retention exceed budgets.

