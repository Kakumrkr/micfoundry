## Summary

Describe the behavior that changed and why.

## Verification

- [ ] `pnpm check` passes on Node 24 with the pinned pnpm version.
- [ ] I added or updated a scenario when the change affects user-visible behavior.
- [ ] For changes to the salon UI, I ran `pnpm shot --check` and reviewed the affected screens.

## Safety review

For each applicable invariant, describe how you verified it.

- [ ] The model proposes and the authenticated host executes. Every write requires an explicit yes to its exact revision.
- [ ] The host derives user, tenant, and permissions from authentication and keeps session data isolated.
- [ ] Read-backs, previews, and audit status come from host records. Retries and reconnects apply a change once.
- [ ] Tool output and field values are data. Provider policies and capture settings preserve the host's data rules.

[Full invariants](https://github.com/Kakumrkr/voice-toolkit/blob/main/docs/ARCHITECTURE.md#rules-that-must-hold)
