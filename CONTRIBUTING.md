# Contributing to MicFoundry

## Windows and Linux setup

Install Git and Node.js 24 (24.2.0 or newer in the 24 line). Activate that Node version in PowerShell on Windows or your shell on Linux. The commands below work in either. The scripted demo needs Git, Node, and pnpm. Install Chrome or Edge to run the visual checks and `tar` to check the npm archives.

```sh
npm install --global pnpm@11.25.0
git clone https://github.com/Kakumrkr/voice-toolkit.git
cd voice-toolkit
pnpm install --frozen-lockfile
pnpm check
pnpm demo --scripted
```

Open the printed address and use a **Try saying** prompt. Ctrl+C stops the demo. Add `--devtools` to inspect and save a practice session. The scripted mode uses recorded model and speech replies with the real salon diary and confirmation journal. It works without provider keys, a GPU, or a microphone.

Run `pnpm shot --check` for salon UI changes. Use `pnpm check:links` to check relative Markdown links and `pnpm check:pack` after building to inspect and install the release archives in a separate app. [Local microphone setup](docs/ARCHITECTURE.md#run-the-sample-app-with-a-microphone) · [Workspace rules](AGENTS.md)

## Add an action

1. Choose the owning host package. Keep salon-specific inputs and terms in the salon sample. Start with a read and declare its model-facing JSON Schema and permission in `defineActions`.
2. Resolve records against the authenticated user's visible data. For writes, supply the host-generated read-back and preview, journal the exact proposal, and bind decisions to the trusted user route. Add undo where the action can be reversed safely.
3. Add a test that runs against the real host and a fresh journal. Use `pnpm voice-check` with your action module to check the manifest and route behavior. [Host guide](packages/action-server/README.md) · [Salon example](packages/salon-desk/src/host.ts)

## Add an adapter

Implement the worker's model or speech contract in the owning package. Declare training and retention behavior and preserve cancellation with the supplied abort signal. A host has to opt in to retention, and the provider must commit to never training on host data. Keep provider credentials out of browser code and tests. Use recorded provider replies for CI. [Worker guide](packages/agent-core/README.md)

## Add a scenario

Start `pnpm demo --scripted --devtools`, run a flow using the practice diary, then select **Save as test** in **Under the hood**. Review the export for private data and put the practice fixture in the scenario directory with an expected action sequence and final diary. Run `pnpm build` then `node --test packages/salon-desk/test/scenarios.test.mjs` to replay it and `pnpm check` for the full suite. [Scenario directory](packages/salon-desk/test/scenarios/) · [Scenario test](packages/salon-desk/test/scenarios.test.mjs)

## What reviewers check

- Scope the pull request to one change and describe the problem, the result, and the checks you ran. Include screenshots for changes people can see. Use practice data in logs and images.
- Keep the worker limited to proposing actions. The authenticated host executes a write only after an explicit yes to the exact revision. A correction requires fresh approval.
- Derive user, tenant, and permissions from authentication. Keep conversation, records, and cached state isolated to their allowed scope.
- Generate read-backs, previews, and audit status from host records. Check that a retry or reconnect executes once. Treat tool output and user-entered fields as data.
- Keep conversation and audio in memory by default. Respect provider training and retention policies and leave sensitive content out of routine traces.

Follow the community conduct policy. Use private reporting for security issues. [Full invariants](docs/ARCHITECTURE.md#rules-that-must-hold) · [Code of conduct](CODE_OF_CONDUCT.md) · [Security policy](SECURITY.md)
