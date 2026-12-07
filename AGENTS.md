# Working in MicFoundry

Read the [invariants](docs/ARCHITECTURE.md#rules-that-must-hold) before touching actions, identity or data handling. Keep the owner's spend at $0: build and test on local models, and use only free plans and the Deepgram signup credit for the hosted demo.

- `packages/action-server` owns host-side action definitions and execution.
- `packages/agent-core` owns the voice worker’s orchestration and adapters.
- `packages/browser-sdk` owns the web client.
- `packages/salon-desk` owns the salon sample: its practice data, host actions and page. Its [README](packages/salon-desk/README.md) lists the records that scenarios rely on.
- Follow the [repository boundaries](docs/ARCHITECTURE.md#repo-boundaries). Keep working notes in ignored `.notes/`. Record a new dependency and its rationale in [the decision log](docs/DECISIONS.md).
- Use Node 24 and the pnpm version pinned in `package.json`. Install with `pnpm install --frozen-lockfile` and run `pnpm check` from the root.

## Rules for every change

- Never weaken, skip, delete or mark `todo` an existing test to make a change pass. If a check cannot pass, keep the failing test and report the measured shortfall.
- Write each new test before its code and watch it fail. Use the real action server, salon store and SQLite journal. Fake only the model and speech providers, with recorded responses checked in beside the test.
- Toolkit packages stay generic. Salon names, fields and wording live only in `packages/salon-desk`.
- The worker never calls `decide` or `undo`. Read-backs, previews, cards and audit entries come from host code, never from model text.
- Prefer Node built-ins: fetch, WebSocket, `node:sqlite`, `node:test`. A new runtime dependency needs a permissive license, a DECISIONS entry and a reason no built-in works.
- Conversation text stays in memory. Traces and logs hold IDs, sizes, token counts and timings, never transcripts or record fields.
- Every latency, accuracy or token figure in the docs comes from a committed results file or test output.
- Split a module before it reaches 400 lines. Keep each change inside its owning package.
- Never spend money, publish a package, change repository settings or post anything without the owner's yes.
- Commit messages have an imperative subject of at most 72 characters and a body that says why. They contain no AI tool names and no co-author trailers.

## Working well here

- Tests import each package's built `dist`. For a fast loop, run `pnpm build`, then `node --test packages/<name>/test/`. Run the full `pnpm check` before every commit.
- `pnpm demo:scripted` runs the salon page with recorded replies and needs no models, LiveKit or keys. Use it for UI work, screenshots and CI.
- The GPU benchmark, the physical audio checks and the local Qwen evals need the owner's RX 9070 XT PC. Never move them to CI or a cloud runner.
- Use Node 24 even if the system Node is older, and never lower `engines`.
