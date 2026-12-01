# Workbench development

Read [the roadmap](docs/roadmap.md), [architecture](docs/architecture.md) and [decisions](docs/decisions.md) before expanding a milestone. Consult the [Codex integration](docs/codex-integration.md) and [Asana integration](docs/asana-integration.md) notes before changing provider behavior.

- Keep Electron main, preload and renderer separated. Validate IPC payloads, restrict senders and expose individual application actions through preload.
- Keep service authentication and privileged actions in main. Treat all provider content as untrusted text. Use OS-backed secure storage for future credentials.
- Preserve scoped external IDs in associations. Keep each provider authoritative for its records and Workbench authoritative for local organisational data. Keep local edits and deletes guarded by the version the editor last read.
- Keep fixtures explicit and development-only. Test Codex integration changes against disposable homes and repositories. Enable live writes only after verifying ownership, concurrency and visibility on the supported backend. Keep observed rollout timestamps separate from execution state and retain no saved history in Workbench storage.
- Run `npm run typecheck`, `npm run lint` and `npm test`. Run `npm run test:e2e` after changes to Electron, preload, persistence or the renderer. Run `npm run probe:codex` when updating protocol assumptions.
- Update README and the relevant architecture, decisions, roadmap or Codex investigation notes as behavior and evidence change.
