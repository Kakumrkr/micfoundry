---
name: session-close
description: Finish a voice-toolkit session. Prove the roadmap gate, update the roadmap status, README, PROJECT.md and DECISIONS, run pnpm check, commit without AI attribution, push to origin/main and confirm GitHub Actions passed. Use at the end of every session or when asked to wrap up, commit or hand off.
---

# Close a session

1. **Prove the gate.** Open the session's contract in `docs/ROADMAP.md`. For each gate line, name the test or results file that proves it and run it. If one is missing or failing, do not close: fix it, or report the shortfall with the measured numbers and keep the gate open.
2. **Check owner checkpoints.** If the contract has one that has not been answered, stop and ask the owner. Do not mark the gate met.
3. **Run `pnpm check`** from the root on Node 24 and fix every failure. Never skip, weaken or delete a test to pass.
4. **Update the docs in place:**
   - `docs/ROADMAP.md`: move the finished session into **Done** as one line with its evidence, and point the status line at the next gate. For a partial session, leave the gate and note what remains.
   - `README.md`: the session plan's done line and **Next gate**, plus any user-facing commands that changed.
   - `PROJECT.md`: rewrite the current picture, following the rule in `AGENTS.md`. Explain new technology in plain language, give what someone can now do and the evidence, and name the next milestone.
   - `docs/DECISIONS.md`: at most one entry, only for a real decision or a new dependency. Six lines at most.
   - Copy figures only from committed results files or this session's test output.
5. **Run `pnpm check` again** to catch doc line caps.
6. **Commit.** Use an imperative subject of at most 72 characters and a body that says what changed and why, with the evidence (test count, benchmark file). Include no AI tool names and no co-author trailers.
7. **Push and verify.** Run `git push origin main`, find the run with `gh run list --commit <sha>`, then `gh run watch <id> --exit-status`. If CI fails, fix forward with a new commit and verify again.
8. **Closing message:** the commit SHA, check results, the CI result, the next gate, carryover, and any owner actions with exact commands.
