# Working in voice-toolkit

Open [the roadmap](docs/ROADMAP.md), find the current gate in its status line and read that session's contract in full before writing code. Read the [invariants](docs/ARCHITECTURE.md#rules-that-must-hold) before touching actions, identity or data handling. Keep the owner's spend at $0: build and test on local models, and use only free plans and the Deepgram signup credit for the hosted demo.

- `packages/action-server` owns host-side action definitions and execution.
- `packages/agent-core` owns the voice worker’s orchestration and adapters.
- `packages/browser-sdk` owns the web client.
- `packages/salon-desk` owns the salon sample: its practice data, host actions and page. Its [README](packages/salon-desk/README.md) lists the records that scenarios rely on.
- Follow the [repository boundaries](docs/ARCHITECTURE.md#repo-boundaries). Keep working notes in ignored `.notes/`. Record a new dependency and its rationale in [the decision log](docs/DECISIONS.md).
- Use Node 24 and the pnpm version pinned in `package.json`. Install with `pnpm install --frozen-lockfile` and run `pnpm check` from the root.
- Before the closing commit of every session, update the [owner’s project guide](PROJECT.md). Rewrite the current picture in place. Keep its two main sections, explain new technology in plain language, and refresh diagrams when the flow changes. Describe what someone can actually do, the evidence checked, and the next milestone. If work was partial or limited to verification, say what was verified or remains open.
- At session close, push the checked commit to `origin/main`, verify its GitHub Actions result, and report the commit, next gate and any carryover in the closing message.

## Rules for every session

- A gate is the minimum, not a menu. Never weaken, skip, delete or mark `todo` an existing test to reach one. If a gate cannot be met, stop, keep the failing test and report the measured shortfall.
- Write each gate test before its code and watch it fail. Use the real action server, salon store and SQLite journal. Fake only the model and speech providers, with recorded responses checked in beside the test.
- Toolkit packages stay generic. Salon names, fields and wording live only in `packages/salon-desk`.
- The worker never calls `decide` or `undo`. Read-backs, previews, cards and audit entries come from host code, never from model text.
- Keep the board sample, its benchmark and their tests passing until S18 replaces them.
- Prefer Node built-ins: fetch, WebSocket, `node:sqlite`, `node:test`. A new runtime dependency needs a permissive license, a DECISIONS entry and a reason no built-in works.
- Conversation text stays in memory. Traces and logs hold IDs, sizes, token counts and timings, never transcripts or record fields.
- Every latency, accuracy or token figure in the docs comes from a committed results file or that session's test output.
- Split a module before it reaches 400 lines. Keep each change inside its owning package.
- Stop at every **Owner checkpoint** in the roadmap and ask, rather than guessing. Never spend money, publish a package, change repository settings or post anything without the owner's yes.
- Commit messages have an imperative subject of at most 72 characters and a body that says why. They contain no AI tool names and no co-author trailers.

## Working well here

- Tests import each package's built `dist`. For a fast loop, run `pnpm build`, then `node --test packages/<name>/test/`. Run the full `pnpm check` before every commit.
- Use the repository skills in `.agents/skills/`: `session-close` to finish every session, and `ui-review` after any change a user can see.
- From S16, `pnpm demo:scripted` runs the salon page with recorded replies and needs no models, LiveKit or keys. Use it for UI work, screenshots and CI.
- The GPU benchmark, the physical audio checks and the local Qwen evals need the owner's RX 9070 XT PC. Never move them to CI or a cloud runner.
- The system Node on the owner's PC may be older than 24. Use the Node 24 and pnpm that Codex provides, and never lower `engines`.
- If a contract is too large for one run, finish a coherent part with its tests. Leave the status line on the same gate and list the rest as carryover.
