# Decisions

## 2026-11-27 — Workspace toolchain

Use TypeScript for strict builds, Biome for linting, and Node 24 with its test runner and `@types/node` for repository checks.
These development dependencies support the three private ESM packages without adding runtime dependencies.
Replaces the empty repository’s manual checks.
