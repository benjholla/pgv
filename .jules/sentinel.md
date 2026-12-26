## Architectural Decision — Safe-Sink XSS Defense Over Model-Layer Regex Sanitization

**Context:** Earlier versions of `src/model.ts` attempted to prevent XSS using regex-based HTML/CSS/URI rewriting (`sanitizeString`). This caused two serious problems:
1. Regex HTML sanitization is fundamentally bypassable if data ever reaches an HTML parsing sink (CSS comments/escapes, zero-width characters, SVG/DOM clobbering, etc.).
2. Rewriting strings in the data model actively corrupted valid program-analysis content (`vector<object>`, `for (int one = 0; ...)`, `connect(online=True)`, `expression(a + b)`, base64 `bytes` containing `+onA=`) and broke lossless JSON round-tripping.

**Security Invariants to Maintain:**
* **`src/model.ts` (Data Layer):** Keep string and `bytes` values lossless. Enforce strict DoS and integrity boundaries: `MAX_STRING_LENGTH` (100,000), `Object.create(null)` null-prototype attribute maps (prototype pollution defense), `Number.isSafeInteger` for `integer`, `Number.isFinite` for `float`, and `Object.freeze()`. Do **not** re-introduce regex HTML/CSS/URI stripping into `src/model.ts`.
* **`src/renderer.ts` (DOM Sink Layer):** Never pass untrusted graph data (`id`, `tags`, `attributes`, `edgeLabel`, string `nodeContent`) into HTML-parsing or code-execution sinks (`innerHTML`, `outerHTML`, `insertAdjacentHTML`, `DOMParser`, `document.write`, `eval`, `new Function`) or unescaped CSS selectors (`querySelector` with interpolated IDs). Always render via `textContent`, `dataset`, `aria-*`, `title`, and `tagToClassName()`.
* **HTML Embedding (`serializeJsonForHtml`):** When host integrations (Jupyter notebooks, static HTML, MCP Apps) embed graph JSON into HTML `<script>` tags, use `serializeJsonForHtml()` to escape `<`, `>`, `&`, U+2028, and U+2029.
* **Custom Host Renderers:** If a host supplies a custom `nodeContent` callback returning an `HTMLElement` with rich HTML or clickable links, the host must use DOM APIs (`textContent`), a real DOM-parser sanitizer (e.g., DOMPurify), and `new URL()` scheme allowlisting (`http:`/`https:`).
