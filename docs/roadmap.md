# Workbench roadmap

## Product evolution

Workbench and The Study have separate launches and packaging from the shared codebase. The first release milestone retains Workbench’s existing profile and gives The Study independent storage and a managed Codex profile. The Windows workflow covers concurrent startup and profile isolation.

The shared shell includes a navigation rail, contextual sidebars, workspace tabs with navigation history, and a collapsible Mission Control view of existing activity and connections. Work Items, Asana, the prompt library and the Codex catalogue use the shell. Live chats open in the centre and keep their execution state when you switch tabs.

The first Projects slice adds searchable, pinnable projects with configurable modules, notes, journal entries, checklists, optional Work Item and Codex chat links, web links, repositories and file references or managed copies. Projects can be archived and restored or permanently deleted. Cover images and links to future personal entities remain follow-up work.

Mission Control now has per-app widget settings and a shared Needs Attention view for Codex and Asana. Alerts can open the source, be acknowledged locally and be restored while current. A command palette searches workspace navigation and supported local records. Phase 5 includes Google Calendar, invitation responses and a compact Gmail inbox in Workbench Mission Control. Mac users can alternatively select an inbox and calendar already synced to Apple Mail and Calendar. The intended account still needs a smoke test for consent or macOS permissions, data accuracy, read-state changes and invitation responses. GitHub activity adds a repository-filtered pull request feed, linked PR status and review requests in Needs Attention. Live GitHub authentication and public pull request data were verified. Access to the intended work repositories still needs a smoke test. The earlier milestones below describe the functionality that carries forward.

### Remaining phase order

Prioritise finishing Workbench before expanding The Study. Phase numbers follow the product brief.

1. **Phase 5 · Work integrations** — verify Google Calendar, Gmail and invitation responses against the intended account and smoke-test GitHub activity with the intended repositories.
2. **Phase 7 · Flexible AI providers** — the first slice adds standalone Ollama chats, model selection and per-message history controls alongside Codex. Further provider integrations can build on the general-chat interface.
3. **Phase 8 · Consolidation and native conveniences** — workspace backup, restore and switching back are available in Settings. Continue with Workbench shortcuts, accessibility, notification improvements and real-account verification.
4. **Phase 6 · Personal experience** — return to The Study’s Home, People, Ideas, Notebook, personal accounts and reminders after the Workbench work above.

## Milestone 0 · Investigation and foundation

Implemented the Electron and React scaffold, read-only overview and inspector, opt-in fixtures, shared domain schemas, service adapter ports, SQLite migration and repository, typed IPC, linting and verification. Ran a disposable App Server probe and recorded findings and unresolved Desktop-specific questions.

## Milestone 1 · Local workspace

Implemented local work item creation, editing and deletion, scoped association editing, repository metadata, notes, tags and per-item colours. Added search, a link filter, persisted theme and sort order, and a resizable three-column shell with keyboard controls. The demo exercises the same workspace actions with an in-memory database.

## Milestone 2 · Codex and prompts

Implemented documented Desktop navigation and new-chat draft handoff, an opt-in read-only local conversation catalogue with recent text history, explicit linking and role assignment, and a persistent prompt library with contextual previews and a favourites toolbar.

Direct sending to an existing chat is available through an opted-in loopback App Server. Desktop owns the conversation ID after a new draft is sent, so linking is explicit.

## Milestone 3 · Asana

Implemented a macOS token connection, workspace selection, paginated incomplete assigned-task sync with cached fallback and parent-child relationships, task detail and filtering, WorkItem linking, and explicit task and comment updates. Project workflows are discovered from sections and editable enum fields. Verification used a simulated Asana API and temporary Electron profiles. Workspace consent and a live-account smoke test remain user-side.

OAuth via a registered Asana application is a separate authentication option for future distribution.

## Current priority · Codex daily use

Added watched conversations, automatic activity indicators for linked work items, and opt-in desktop alerts. The Prompt Library can prepare a draft with work item context. A disposable queue experiment verified acceptance without delivery to the owning server. Keep testing supported shared execution separately from saved-file observation.

Added live chat on a configured App Server, including chat creation and linking, streamed replies, tool activity, paged history, steering, stopping, command and file approvals, and user questions. Switching between linked chats keeps their runs independent. Desktop-owned chat submission is separate work.

Workbench can start a private App Server from Settings, open Codex’s browser sign-in, and remember automatic startup. An explicitly configured shared server remains supported.

The live composer now supports provider-supplied model and reasoning choices, native image selection, workspace file references, and per-chat drafts while Workbench is open.

Live chats can hold one queued follow-up, edit or remove it, and send it after the active turn succeeds. Failed or stopped turns leave the follow-up paused for review.

Live transcripts render Markdown and fenced code, copy code, find matches in loaded turns, and open workspace file references at the requested line.

The live Changes panel shows uncommitted Git diffs beside the transcript. Select additions or deletions and send a scoped review comment to the same chat, or add it to the chat draft. Branch comparison remains separate work.

New chats can use the current checkout or an isolated worktree based on a selected branch. Workbench remembers checkout ownership per chat and can remove a clean worktree while keeping its branch.

Desktop handoff checks for the same saved chat in Desktop’s local profile. Chats from a separate profile can export a local transcript and open an unsent Desktop draft with the work item and checkout context. The new Desktop chat can link back to the original work item.

## Milestone 4 · Priorities, archive and checklists

Added collapsible priority sections, a shared priority for linked Asana tasks and work items, and a restorable local archive for Asana tasks, Codex conversations and work items. Asana task panels can link several Codex chats with independent roles. A local checklist follows each scoped task or subtask and can be edited from Workbench or a local Codex command. Todoist is out of scope for this workflow.

## Milestone 5 · Consolidation

Add attention views, notification deduplication and deadline alerts, the macOS menu bar, and read-only Git and worktree inspection. Expand keyboard access, failure recovery and integration coverage.
