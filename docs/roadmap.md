# Workbench roadmap

## Milestone 0 · Investigation and foundation

Implemented the Electron and React scaffold, read-only overview and inspector, opt-in fixtures, shared domain schemas, service adapter ports, SQLite migration and repository, typed IPC, linting and verification. Ran a disposable App Server probe and recorded findings and unresolved Desktop-specific questions.

## Milestone 1 · Local workspace

Implemented local work item creation, editing and deletion, scoped association editing, repository metadata, notes, tags and per-item colours. Added search, a link filter, persisted theme and sort order, and a resizable three-column shell with keyboard controls. The demo exercises the same workspace actions with an in-memory database.

## Milestone 2 · Codex and prompts

Implemented documented Desktop navigation and new-chat draft handoff, an opt-in read-only local conversation catalogue with recent text history, explicit linking and role assignment, and a persistent prompt library with contextual previews and a favourites toolbar.

Direct sending to an existing chat is available through an opted-in loopback App Server. Desktop-owned chat submission, queueing, approval handling, interrupts and authoritative live state remain future work. Desktop owns the conversation ID after a new draft is sent, so linking is explicit.

## Milestone 3 · Asana

Implemented a macOS token connection, workspace selection, paginated incomplete assigned-task sync with cached fallback and parent-child relationships, task detail and filtering, WorkItem linking, and explicit task and comment updates. Project workflows are discovered from sections and editable enum fields. Verification used a simulated Asana API and temporary Electron profiles. Workspace consent and a live-account smoke test remain user-side.

OAuth via a registered Asana application is a separate authentication option for future distribution.

## Current priority · Codex daily use

Added watched conversations, automatic activity indicators for linked work items, and opt-in desktop alerts. The Prompt Library can prepare a draft with work item context. A disposable queue experiment verified acceptance without delivery to the owning server. Keep testing supported shared execution separately from saved-file observation.

## Milestone 4 · Priorities, archive and checklists

Added collapsible priority sections, a shared priority for linked Asana tasks and work items, and a restorable local archive for Asana tasks, Codex conversations and work items. Asana task panels can link several Codex chats with independent roles. A local checklist follows each scoped task or subtask and can be edited from Workbench or a local Codex command. Todoist is out of scope for this workflow.

## Milestone 5 · Consolidation

Add attention views, notification deduplication and deadline alerts, the macOS menu bar, and read-only Git and worktree inspection. Expand keyboard access, failure recovery and integration coverage.
