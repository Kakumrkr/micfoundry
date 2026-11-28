# Working in voice-toolkit

Start with the current gate in [the session plan](README.md#session-plan-for-codex). Read the [invariants](README.md#rules-that-must-hold) before touching actions, identity or data handling. Keep Pepper integration in Pepper’s repository.

- `packages/action-server` owns host-side action definitions and execution.
- `packages/agent-core` owns the voice worker’s orchestration and adapters.
- `packages/browser-sdk` owns the web client.
- Follow the [repository boundaries](README.md#repo-boundaries). Keep working notes in ignored `.notes/`. Record a new dependency and its rationale in [the decision log](docs/DECISIONS.md).
- Use Node 24 and the pnpm version pinned in `package.json`. Install with `pnpm install --frozen-lockfile` and run `pnpm check` from the root.
- Before the closing commit of every session, update the [owner’s project guide](PROJECT.md). Rewrite the current picture in place. Keep its two main sections, explain new technology in plain language, and refresh diagrams when the flow changes. Describe what someone can actually do, the evidence checked, and the next milestone. If work was partial or limited to verification, say what was verified or remains open.
- At session close, push the checked commit to `origin/main`, verify its GitHub Actions result, and report the commit, next gate and any carryover in the closing message.
