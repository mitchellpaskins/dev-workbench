# Workbench architecture

## Runtime boundaries

| Location | Responsibility |
| --- | --- |
| `src/main/application` | Compose local data and service results into application views. |
| `src/main/database` | Open and migrate the Workbench SQLite database. Persist work items, workspace preferences, organisation and checklists. |
| `src/main/integrations` | Define integration ports for Asana and Codex alongside the legacy Todoist contract. The Codex adapter observes saved sessions and builds Desktop handoff links. The Asana adapter owns REST API access and the assigned-task cache. |
| `src/main/ipc` | Restrict IPC to the trusted top-level renderer and validate requests and responses. |
| `src/preload` | Expose typed workspace, preference, organisation, checklist, prompt library, Codex and Asana actions. |
| `src/renderer` | Render workspace, Asana tasks, Codex catalogue, and prompt library views. TanStack Query owns overview, preference and prompt data. Zustand owns workspace navigation, search, filtering and selection. |
| `src/shared` | Define Zod schemas, domain types and IPC contracts used across processes. |
| `tools` and `tests` | Keep protocol experiments and verification separate from normal app startup. |

The window uses context isolation and a sandboxed preload. Main denies navigation, additional windows and session permission requests. The built renderer uses a restrictive Content Security Policy. The hot-reload server binds to loopback and its URL is accepted only by a development build. The IPC bridge has no general-purpose network, shell or file operations. Provider errors are shown independently without passing raw exceptions to the renderer.

## Ownership and storage

A WorkItem has an optional Asana link and lists of Codex and Todoist links. Each external reference carries a stable provider-side ID and a scope such as a workspace, Codex host or account. Conversation links can carry a role. A WorkItem also owns local notes, tags, display preferences, its repository path and branches, and pull request links. A repository path identifies a specific local checkout or worktree.

Migration 1 stores each validated WorkItem aggregate as a SQLite JSON document keyed by UUID, with a separate index for recency. It stores associations and local metadata together while their queries are simple. Database transactions advance `PRAGMA user_version` together with the schema. Migration 2 adds a single preferences row for theme, sort order and panel widths. Migration 3 adds the Codex discovery preference and the ordered prompt library, seeded once. Migration 4 stores Codex watches, their latest observed turn result, and unread flags. Work item writes are local and atomic. Updates and deletions compare the last-seen timestamp with the stored version so a stale editor cannot overwrite a newer edit. Normalize associations in a migration if future cross-item lookup or uniqueness requirements justify it.

Asana owns task fields and Codex owns conversation data. Workbench owns links and local organisation. Legacy Todoist links remain in stored documents. For providers, the local workspace persists scoped identifiers. A manually entered link can be displayed before a provider is connected. Codex titles and recent history are read on demand from the selected local home. History is held in the renderer only while the detail view is open. When cache layers arrive, track fetch timestamps and render staleness. Any cross-service write should be initiated through an explicit user action. Keep credentials and privileged provider commands in main.

Migration 5 stores priority and archive state by entity kind and scoped ID. Archive entries keep a display title and timestamp so bounded catalogues and cache refreshes can change independently. Each priority and archive section stores its own collapse state. Restore retains the item’s priority assignment. Migration 6 stores each checklist job separately, keyed by a scoped Asana task or independent work item. Asana-linked companions share their task’s checklist. Linking an independent item moves its jobs to that shared checklist in the same database write. Migration 7 gives each linked Asana task and its work items one priority under the Asana reference. For divergent legacy settings, an existing High or Low Asana priority takes precedence. Otherwise the migration keeps the highest customised priority across its companions. Archive state stays attached to each record. Migration 8 extends watch storage to track linked chats automatically while keeping desktop notifications opt-in.

The Electron checklist bridge and the local `tools/checklist.ts` command use the same database operations. Changes target an individual job. Rename and remove compare against its last-seen text. Codex instructions carry the task reference and local database path and require an explicit copy action. The command has access to Workbench checklist actions and uses no Asana credential.

## Asana boundaries

Asana tokens are validated against the account before main saves them. The native macOS input returns the token to main and Electron Safe Storage encrypts it with OS-backed storage. The renderer receives connection status, workspace IDs and task data through validated actions. Main sends bearer credentials only to fixed Asana API paths and follows pagination by offset.

A separate versioned `asana.sqlite` database holds connection metadata, selected workspaces and cached incomplete assigned-task summaries and parent references. Successful full refreshes replace the cache in a transaction. A failed page leaves the previous snapshot available. A connection change invalidates work in flight, and local writes check the connection revision before updating cached rows. Descriptions, comments and incomplete child lists are read on demand from Asana. See [Asana integration](asana-integration.md).

## Integration behavior

The initial UI reads a single overview page per active adapter. Dedicated use cases can preserve cursors and expose pagination as providers are added. Provider failure degrades its own response and preserves the remaining overview. Codex capability flags describe features actually exposed by the active adapter, and execution data records its evidence level. Use authoritative runtime events when available and represent missing information as unknown. Demo adapters are injected only by the demo build. An in-memory SQLite database gives the demo the same workspace behavior as local mode. Its synthetic providers have no real destinations or submission actions.

The `PromptTemplate` schema captures metadata, role applicability, detected variables, order, preview preferences and preferred submission behavior. Prompt edits use version guards. The composer can choose any saved template. Work-item Ingest creates and links the first chat for an Asana task. Review, Deliberate and update, and the template picker open for one fixed linked chat. Drafts use the current task and item context. Reordering swaps adjacent positions in one transaction. Templates resolve against typed context once. Missing values remain visible for manual editing. A new draft needs an explicit destination and action before Workbench calls the Desktop link handler. The composer can write a reviewed draft to the clipboard on an explicit click. **Send to Codex** uses a narrow IPC action. Main connects to an explicitly configured loopback App Server, verifies the selected local thread is loaded and idle, then submits one `turn/start` request. The renderer supplies the target UUID and text. Ingest uses a version-checked SQLite update to attach the App Server’s new chat ID only when the ticket is still unlinked. Main starts the intake turn after the link is saved. The operating-system shell and the App Server endpoint stay in main.


## Saved Codex activity

A main-process poll checks explicitly watched IDs while local discovery is enabled. The reader derives turn outcomes from complete saved events and keeps runtime state unknown. Compare-and-set updates deduplicate by watch generation and turn ID. Only the latest new saved result per watched thread is retained. The UI uses a separate query for watches and unread counts. Desktop alerts hide conversation content and skip results written before the current Workbench process launched. The same reader checks linked chats roughly every 15 seconds and keeps only metadata for unchanged files. Pending is inferred from an unmatched root turn start in a recently updated rollout. The work item list uses unacknowledged completion outcomes for its unread and attention indicators.
