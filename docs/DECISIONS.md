# Decisions

## 2026-11-27 — Workspace toolchain

Use TypeScript for strict builds, Biome for linting, and Node 24 with its test runner and `@types/node` for repository checks.
These development dependencies support the three private ESM packages without adding runtime dependencies.
Replaces the empty repository’s manual checks.

## 2026-11-27 — Local speech baseline

Use whisper.cpp base.en on Vulkan for short English staff commands. It finalized faster and matched more reference transcripts on the four synthetic requests in [the paired benchmark](../bench/results/rx-9070-xt.json).
The Windows benchmark uses isolated sherpa-onnx Node bindings for Nemotron and Kokoro, the Vulkan whisper.node binding, and a pinned llama.cpp server for Qwen.
Replaces the open speech-recognition choice. Keep Nemotron as the streaming comparator for longer utterances.

## 2026-11-27 — Host action declarations

Use one JSON Schema for local proposal validation and MCP tool discovery. Ajv 8 compiles the host’s schemas and checks arguments without coercing them.
The host declares each effect and can require confirmation for a read. Every write and destructive action requires confirmation.
This settles the previously open action declaration format.

## 2026-11-27 — Durable execution claims

Use Node's built-in SQLite support to commit the exact proposal, execution or undo claim, and corresponding audit events before calling host code.
A retry can observe that a handler started even across a restart. If the host outcome is uncertain, keep the request closed to replay and reconcile it with the host.
This settles the storage choice for Session 3 without adding a package.

## 2026-11-29 — Text worker and host contract

The worker uses the action-server workspace package for shared proposal and schema types. Node fetch carries model and host requests.
Replay model responses against the real host journal in CI and run the same inventory scenario against local Qwen for inference evidence.
This replaces the agent-core skeleton without introducing a third-party runtime dependency.
