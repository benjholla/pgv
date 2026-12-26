## 2026-07-09 - Repository Hygiene and Debt Cleanup
- Removed obsolete `useSearch: true` parameter from `examples/vite-static/src/main.ts` and `examples/vite-dynamic/src/main.ts` since the search UI is now enabled unconditionally and the option was removed from `GraphViewOptions`.
- Cleaned up lingering TSDoc comments and removed `version` and `graphId` across `src/model.ts` and test files, consistent with the architectural decision that these properties have been permanently removed.
- Refactored all uses of `applyGraphDiff` to match the updated 2-argument signature by removing the obsolete 3rd parameter.
- Ensured that TypeDoc, tests, and build tools complete successfully with the cleaned-up configurations.
## 2024-07-10 - Document Unused but Necessary Groundwork Parameters

When a parameter (like `schema` in `GraphView` constructor) appears unused but serves as groundwork for future architectural features (e.g., semantic containment relationships), it is crucial to fully document its intent using TSDoc rather than removing it. Removing it destroys planned context, while documenting it prevents documentation rot and confusion for future developers.
## 2024-05-18 - TypeDoc validation\n**Learning:** When adding TSDoc comments to functions or classes, ensure there are no blank lines between the TSDoc block and the declaration. TypeDoc will detach the comment if separated by empty lines, leading to validation failures.\n**Action:** Use `pnpm run docs` to verify TypeDoc generation after modifying public API surfaces and fix any reported warnings or missing documentation.\n
## 2024-07-25 - Updated CI branches to main\n**Learning:** The default branch is now `main`. Ensure that all GitHub Actions workflows reference `main` instead of `master` to prevent pipeline failures.\n**Action:** Replaced `master` with `main` in `.github/workflows/ci.yml` and `.github/workflows/deploy-demo.yml`.
## 2024-05-18 - Ensure minimal public API surface area

**Learning:** Internal utilities like `tagToClassName` were mistakenly exported in `src/index.ts`, leading to an unnecessarily large public API surface.

**Action:** Removed internal exports from the `src/index.ts` file and added `@internal` to their TSDocs to hide them from the public API and generated TypeDoc documentation. Keep the public API minimal.
## 2026-07-09 - Repository Hygiene and Debt Cleanup\n- Updated `README.md` and `examples/README.md` to accurately document the `vite-blog` example, improving discoverability.
## 2026-07-09 - Repository Organization and Clutter Reduction
- Improved repository hygiene by identifying `examples/static-tester` as an internal test fixture for Playwright and moving it to `test/static-tester`. Updated `package.json` scripts and removed misleading documentation from `examples/README.md`.
- Fixed a TSDoc formatting issue for the internal utility `tagToClassName` in `src/renderer.ts`, ensuring the `@internal` tag correctly omits it from the public TypeDoc generated API.
- Re-organized the repository by moving `pgv-exporter` inside the `examples/` directory to adhere to the hierarchical organization principle, updating corresponding configurations in `package.json`.
- Removed `static-tester` from `README.md` to prevent new users from misinterpreting internal testing tools as examples.
- Corrected the `tsconfig.json` path that previously pointed to the non-existent `examples/static-tester` instead of `test/static-tester`.
- Added the `@internal` tag to `traverseDfs` in `src/model.ts` to properly prevent it from appearing in TypeDoc-generated public API reference documentation.
- Removed the duplicate `@internal` tag from `traverseDfs` in `src/model.ts` to ensure TypeDoc correctly parses the documentation block and correctly hides it from public API documentation without errors.
## 2024-07-26 - Documentation Overhaul and Clarification
- Updated `README.md` to clarify the project's purpose and benefits (topological determinism, portability, extensibility) to reduce friction for new users.
- Refined `examples/README.md` to provide more precise and actionable descriptions of each example, emphasizing how they differ and what capabilities they showcase.
- Formatted `ARCHITECTURE.md` to remove duplicated text and enhance readability, ensuring that the architecture overview is concise and obvious.
- Refined TSDoc comments for `GraphView` constructor `schema` parameter in `src/renderer.ts`.
- In `@pgv/graph-core` e2e tests, avoid `any` types when interacting with Playwright or the browser environment. Import and use the `Page` type from `@playwright/test` for page arguments, and use strict unknown casting for global `window` injections (e.g., `(window as unknown as { myFunction: () => void })`) instead of `(window as any)`.
