# Security policy

## Supported versions

Security fixes target the current `0.x` minor release and the `main` branch. Use the newest patch of the supported release. All three published packages use the same version.

## Report a vulnerability privately

Use **Report a vulnerability** in the repository's Security tab. GitHub opens a private advisory visible to the maintainers and the reporter. Keep findings out of public issues, discussions, and pull requests while they are being investigated. [Private report form](https://github.com/Kakumrkr/voice-toolkit/security/advisories/new)

Include the affected package, version or commit, demo or deployment mode, observed impact, and the smallest case that shows it with practice data. Please remove credentials, live invitations, transcripts, personal data, and real tenant records. Maintainers will coordinate verification, fixes, and disclosure in the advisory.

## In scope

- A write, destructive action, or undo that runs without an explicit yes to its exact proposal revision.
- Cross-tenant access or execution using another user's permissions.
- An action that executes twice after a retry, a reconnect, or concurrent confirmation.
- A bypass of adapter training or retention policy, capture consent, or session isolation.

Report unsafe defaults or integration guidance that can produce one of these outcomes as well. [Architecture and invariants](docs/ARCHITECTURE.md#rules-that-must-hold)
