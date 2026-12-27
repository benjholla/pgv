# PGV Examples

This directory contains executable examples demonstrating how to use `@pgv/graph-core` in various environments.

The sample graphs in these examples are annotated with XCSG schema tags and attributes (using `XCSG_SCHEMA` or `sample-schema.json` with `XCSG.Contains` and `XCSG.name`).
For more information, see: [XCSG Compendium Introduction](https://medium.com/ensoft/xcsg-compendium-introduction-a0822cf9f721)

## Available Examples

### 1. Static Vite Frontend (`vite-static`)
A minimal, self-contained frontend demonstrating basic layout and rendering without requiring a backend. It fetches `./sample-cfg.json` and `./sample-schema.json` from its `public/` directory, constructs a `GraphSnapshot`, and mounts a `GraphView` that computes the layout automatically.

**To run:**
From the root of the repository, execute:
```bash
pnpm run dev:static
```

### 2. Static Vite Blog Frontend (`vite-blog`)
Demonstrates how to embed `@pgv/graph-core` as multiple independent, interactive `GraphView` instances within a larger document (like a blog post or documentation page), showcasing per-instance scoping, collapsed controls, and independent theming.

**To run:**
From the root of the repository, execute:
```bash
pnpm run dev:blog
```

### 3. Static History Demo (`vite-static-history`)
Demonstrates how to apply incremental `GraphDiff` additions and removals via `graphView.applyDiff(diff)` and navigate backward and forward through diff history with FLIP transitions.

**To run:**
From the root of the repository, execute:
```bash
pnpm run dev:static-history
```

### 4. Dynamic Vite Frontend (`vite-dynamic`)
A frontend that fetches JSON graph data dynamically from `http://localhost:8080/api/graphs/cfg-main`, merges `XCSG_SCHEMA` with the returned schema, and demonstrates `applyDiff` and `smartView` callbacks. This example requires the `spring-boot-producer` backend to be running.

**To run:**
Ensure the backend is running first (see below), then from the root of the repository, execute:
```bash
pnpm run dev:dynamic
```

### 5. Spring Boot Backend (`spring-boot-producer`)
A sample Java 17 Spring Boot backend that uses `pgv-exporter` to serve immutable graph snapshots as JSON to be consumed by `vite-dynamic`.

**To run:**
From the root of the repository, execute (this installs `examples/pgv-exporter` first, then starts Spring Boot):
```bash
pnpm run dev:backend
```
Alternatively, install `examples/pgv-exporter` with Maven first and then start `spring-boot-producer`:
```bash
mvn -f examples/pgv-exporter/pom.xml install
mvn -f examples/spring-boot-producer/pom.xml spring-boot:run
```

### 6. Java JSON Exporter (`pgv-exporter`)
A dependency-free Java 17 helper library (`dev.pgv:pgv-exporter`) for streaming `ExportGraph` snapshots and `ExportGraphDiff` deltas into PGV JSON. Used as a Maven dependency by `spring-boot-producer`.
