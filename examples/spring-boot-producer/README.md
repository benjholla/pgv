# Spring Boot Graph Producer Example

This example represents a backend graph producer. It uses the local `examples/pgv-exporter` Java library to emit immutable graph snapshots as JSON and does not include layout, coordinates, selection, filters, or renderer state.

## Running

The easiest way from the repository root (installs `examples/pgv-exporter` into your local Maven repository first, then starts Spring Boot):

```bash
pnpm run dev:backend
```

Or with Maven directly from the repository root:

```bash
mvn -f examples/pgv-exporter/pom.xml install
mvn -f examples/spring-boot-producer/pom.xml spring-boot:run
```

If your Maven installation cannot resolve the `spring-boot` prefix, use the full plugin coordinate:

```bash
mvn -f examples/spring-boot-producer/pom.xml org.springframework.boot:spring-boot-maven-plugin:3.3.5:run
```

## Endpoint

Fetch the sample control-flow graph:

```text
GET http://localhost:8080/api/graphs/cfg-main
```

The `examples/vite-dynamic` demo fetches directly from this endpoint (`pnpm run dev:dynamic`).
