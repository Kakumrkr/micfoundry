# Decisions

## 2026-11-27 — Workspace toolchain

Use TypeScript for strict builds, Biome for linting, and Node 24 with its test runner and `@types/node` for repository checks.
These development dependencies support the three private ESM packages without adding runtime dependencies.
Replaces the empty repository’s manual checks.

## 2026-11-27 — Local speech baseline

Use whisper.cpp base.en on Vulkan for short English staff commands. It finalized faster and matched more reference transcripts on the four synthetic requests in [the paired benchmark](../bench/results/rx-9070-xt.json).
The Windows benchmark uses isolated sherpa-onnx Node bindings for Nemotron and Kokoro, the Vulkan whisper.node binding, and a pinned llama.cpp server for Qwen.
Replaces the open speech-recognition choice. Keep Nemotron as the streaming comparator for longer utterances.
