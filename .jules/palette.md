## 2026-08-09 - [Added aria-disabled to Smart View Controls]
**Learning:** In `@pgv/graph-core`, disabled interactive buttons (like Search, History, or Smart View controls) use `aria-disabled="true"` rather than the native `disabled` attribute to preserve focusability for keyboard navigation and tooltips. Click handlers must explicitly return early if this attribute is set, and CSS must provide corresponding visual feedback (e.g., opacity and cursor changes).
**Action:** When adding new controls, ensure their disabled states are explicitly modeled with `aria-disabled="true"` and verified in event listeners, instead of relying on native disabled attributes which break accessibility patterns in this repo.

## 2026-08-09 - [Added type="button" to dynamic buttons]
**Learning:** In `@pgv/graph-core`, when dynamically creating interactive `<button>` elements via DOM APIs (e.g., node collapse toggles in `src/renderer.ts`), always explicitly set `type="button"`. If omitted, buttons implicitly act as submit buttons and can cause accidental page reloads when the graph is embedded inside external HTML forms.
**Action:** When creating a new `<button>` programmatically, ensure `btn.type = "button";` is immediately assigned.

## 2026-08-11 - [Added explanatory tooltips to disabled aria-disabled buttons]
**Learning:** In `@pgv/graph-core`, when using `aria-disabled="true"` on interactive control buttons, dynamically updating their `title` and `aria-label` attributes to explicitly explain *why* the action is disabled (e.g., 'Cannot decrease below 0 steps' or 'Already transitively walking') provides a significant UX and accessibility enhancement for both sighted and screen reader users. This turns a generic disabled state into actionable feedback.
**Action:** When implementing or updating buttons that rely on `aria-disabled="true"`, always assign context-aware `title` and `aria-label` strings that explain the disabled reason, rather than leaving them statically set to their enabled labels.
## 2026-08-12 - Prevent duplicate clicks on disabled download controls
**Learning:** When using `aria-disabled="true"` to signify a disabled state (to preserve keyboard focusability for accessibility), it is critical to explicitly check this attribute in the click event handlers and return early (`if (btn.getAttribute("aria-disabled") === "true") return;`). Otherwise, users can spam-click buttons during asynchronous operations, leading to overlapping backend logic or incorrect UI state updates.
**Action:** Always pair `aria-disabled="true"` toggle logic with an early-return check in the corresponding `addEventListener("click", ...)` block for custom interactive components.
## 2024-10-24 - Accessibility improvements for compound node toggles
**Learning:** Adding `aria-controls` explicitly linked to a generated node ID allows screen readers to natively understand the relationship between a custom programmatic expand/collapse toggle and its associated bounding container. The absence of this creates ambiguity about what the toggle actually expands or collapses in a complex graph visualization DOM structure.
**Action:** When implementing custom expand/collapse buttons in a generated DOM, ensure the associated container is assigned a unique, safely-encoded ID and set `aria-controls` on the button to reference it.

## 2026-08-19 - [Use human-readable names for expand/collapse toggle ARIA labels]
**Learning:** In `@pgv/graph-core`, when dynamically creating expand/collapse toggle buttons for compound nodes, using the internal `node.id` (often a UUID or hash) for `title` and `aria-label` attributes creates an unhelpful experience for screen reader users and those reading tooltips.
**Action:** Always use the human-readable `nodeTitle` (derived from `XCSG.name` or falling back to `id`) for accessibility labels to ensure meaningful context is provided.

## 2026-08-20 - [Structural Grouping for Interactive Controls]
**Learning:** Multiple related interactive controls (like pan, zoom, miscellaneous, download, and history controls) visually grouped together must also be structurally grouped for screen readers using `role="group"` and an appropriate `aria-label` on their container element. Without this, non-visual users lose the spatial context of what the controls belong to.
**Action:** When creating containers for grouped control buttons, always include `role="group"` and an `aria-label` describing the group's purpose.

## 2026-08-21 - [Preserve structural inset borders when adding focus rings]
**Learning:** When fixing focus styles, ensure all component variants (like collapsed states) receive appropriate focus rings that preserve their specific structural inset borders. In `@pgv/graph-core`, elements like compound nodes use `box-shadow` for both their base drop shadows and structural inset borders. If a `:focus-visible` rule blindly sets a new `box-shadow` for the focus ring without restating these base and structural shadows, the element visually loses its borders and depth.
**Action:** When adding `:focus-visible` styles that rely on `box-shadow` (e.g., `var(--pgv-focus-shadow)`), always explicitly restate the element's base drop shadows (like `var(--pgv-node-shadow)`) and any variant-specific inset borders (like the left accent border in collapsed states) so they are preserved upon receiving focus.
