# Contributing to @pgv/graph-core

Thank you for your interest in contributing to `@pgv/graph-core`! This document provides guidelines for setting up your environment, making changes, and submitting pull requests.

## Development Environment Setup

This project uses `pnpm` as its package manager. Please ensure you have `pnpm` installed.

1.  **Install dependencies:**
    ```bash
    pnpm install
    ```

## Development Commands

*   **Run type checking:**
    ```bash
    pnpm run typecheck
    ```
*   **Run unit and integration tests:**
    ```bash
    pnpm run test
    ```
*   **Build the library and standalone bundle:**
    ```bash
    pnpm run build
    ```
*   **Verify package exports, JSON Schemas, and standalone bundle:**
    ```bash
    pnpm run test:packaging
    ```
*   **Run Playwright E2E tests** (requires Playwright browsers via `pnpm exec playwright install`):
    ```bash
    pnpm run test:e2e
    ```
*   **Run benchmarks:**
    ```bash
    pnpm run bench
    ```
*   **Generate API documentation:**
    ```bash
    pnpm run docs
    ```

## Testing Philosophy

We prioritize repository confidence, correctness, strict invariants, explicit specifications, behavioral verification, and deterministic tests. Treat broken or disabled tests as high-priority technical debt.

*   Always run `pnpm run test` and ensure all tests pass before opening a PR.
*   If you add a new feature or fix a bug, write behavioral tests that verify the expected behavior.

## Documentation Philosophy

Documentation is part of the product and should evolve with the code.

*   Ensure documented capabilities accurately reflect the implementation.
*   Clearly separate **implemented behavior**, **design rationale**, and **future roadmap/proposals**—never document planned features as already implemented.
*   Whenever documentation contradicts implementation, verify the intended behavior and update the documentation accordingly.
*   Every public API must be documented using TSDoc. Run `pnpm run docs` to ensure there are no validation warnings.

## Pull Request Guidelines

1.  Read all relevant documentation (`README.md`, `ARCHITECTURE.md`, and `AGENTS.md`) to understand the project's architecture and invariants.
2.  Review existing open Pull Requests to avoid duplicating work.
3.  Write tests for new functionality and bug fixes.
4.  Run local verification commands (`typecheck`, `test`, `build`, `test:packaging`, `docs`, and `test:e2e` when UI/layout changes are involved).
5.  Provide a clear, descriptive PR title and summary of changes.
