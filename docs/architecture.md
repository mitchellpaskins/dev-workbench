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

## Product boundaries

Both products use the same runtime. The packaged application embeds its own product ID, and local Electron development defaults to Workbench with an explicit Study launch option. Main selects the product before taking the instance lock, and the overview supplies the renderer with the resulting identity. Workbench keeps its existing Electron profile and data paths. The Study uses its own Electron and Chromium profile before any database, browser window or integration opens. Each package declares a separate bundle ID, icon and Windows app identity.

Managed Codex receives the product’s own `CODEX_HOME` and workspace. Each process uses Codex keyring storage. The shared Desktop catalogue, Asana cache and vault, and the Workbench external App Server configuration only initialise in Workbench. The Study’s local catalogue reads its own managed profile, and its shared Desktop handoff actions return unavailable. The product split leaves existing database schemas in place. The product smoke test restores a fixture database with SQLite’s backup API and checks both profiles and their server lifecycles using disposable data.

## Contextual workspace

The shared shell uses a navigation rail, contextual list and optional Mission Control panel. Migration 11 adds Mission Control width and both panel visibility preferences. The contextual sidebar uses the existing sidebar width. Work Item details occupy the centre. Workspace tabs and their back and forward history live in the renderer for the current session.

Live chat tabs use the Codex provider and the normalised local thread ID as their route key. Work Item context changes the available related chats and handoff metadata. The App Server continues to own execution, queue and approvals. Hidden chat tabs retain local UI state and stop reading transcript revisions, so they can receive unread activity while another tab is visible. The shell polls lightweight runtime status separately.

Mission Control reuses the shell’s overview, live status and saved-activity queries. Widgets supply their own retry controls and retain cached rows on feed failures. Migration 13 stores widget order, visibility, collapse and event acknowledgements per product. Local acknowledgement changes only the alert view. Provider actions use their original chat or task controls. Live and saved terminal signals share a key derived from the scoped chat and turn ID. Request and queue signals have independent identities and disappear when their source clears. The existing saved-watch notifier remains the source for opt-in native banners.

## Ownership and storage

A WorkItem has an optional Asana link and lists of Codex and Todoist links. Each external reference carries a stable provider-side ID and a scope such as a workspace, Codex host or account. Conversation links can carry a role. A WorkItem also owns local notes, tags, display preferences, its repository path and branches, and pull request links. A repository path identifies a specific local checkout or worktree.

Migration 1 stores each validated WorkItem aggregate as a SQLite JSON document keyed by UUID, with a separate index for recency. It stores associations and local metadata together while their queries are simple. Database transactions advance `PRAGMA user_version` together with the schema. Migration 2 adds a single preferences row for theme, sort order and panel widths. Migration 3 adds the Codex discovery preference and the ordered prompt library, seeded once. Migration 4 stores Codex watches, their latest observed turn result, and unread flags. Work item writes are local and atomic. Updates and deletions compare the last-seen timestamp with the stored version so a stale editor cannot overwrite a newer edit. Normalize associations in a migration if future cross-item lookup or uniqueness requirements justify it.

Asana owns task fields and Codex owns conversation data. Workbench owns links and local organisation. Legacy Todoist links remain in stored documents. For providers, the local workspace persists scoped identifiers. A manually entered link can be displayed before a provider is connected. Codex titles and recent history are read on demand from the selected local home. History is held in the renderer only while the detail view is open. When cache layers arrive, track fetch timestamps and render staleness. Any cross-service write should be initiated through an explicit user action. Keep credentials and privileged provider commands in main.

Migration 5 stores priority and archive state by entity kind and scoped ID. Archive entries keep a display title and timestamp so bounded catalogues and cache refreshes can change independently. Each priority and archive section stores its own collapse state. Restore retains the item’s priority assignment. Migration 6 stores each checklist job separately, keyed by a scoped Asana task or independent work item. Asana-linked companions share their task’s checklist. Linking an independent item moves its jobs to that shared checklist in the same database write. Migration 7 gives each linked Asana task and its work items one priority under the Asana reference. For divergent legacy settings, an existing High or Low Asana priority takes precedence. Otherwise the migration keeps the highest customised priority across its companions. Archive state stays attached to each record. Migration 8 extends watch storage to track linked chats automatically while keeping desktop notifications opt-in.

The Electron checklist bridge and the local `tools/checklist.ts` command use the same database operations. Changes target an individual job. Rename and remove compare against its last-seen text. Codex instructions carry the task reference and local database path and require an explicit copy action. The command has access to Workbench checklist actions and uses no Asana credential.

Migration 12 adds projects, project notes and journal entries, resource records, and separate Work Item and local Codex chat membership tables. A unique Work Item membership enforces one optional parent project. Foreign keys remove membership when either end is deleted. Project archive preserves its associations. Permanent deletion requires an archived project and a current version. Only project-owned rows and managed file copies are removed. Existing checklist rows keep their original IDs and order. New project checklist owners use the same IPC and local command as Work Item and Asana checklists.

The project tab key is the local project UUID. Work Item backlinks open that tab, and project chat links use the same Codex tab key as the rest of the app. Attachment paths are generated in the product’s profile. Original files, folders and repositories are stored as references selected through native pickers. Main validates stored resources before opening web links or revealing files. A project stores local association metadata and passes no project content to Codex when a chat is linked.

## Asana boundaries

Asana tokens are validated against the account before main saves them. The native macOS input returns the token to main and Electron Safe Storage encrypts it with OS-backed storage. The renderer receives connection status, workspace IDs and task data through validated actions. Main sends bearer credentials only to fixed Asana API paths and follows pagination by offset.

A separate versioned `asana.sqlite` database holds connection metadata, selected workspaces and cached incomplete assigned-task summaries and parent references. Successful full refreshes replace the cache in a transaction. A failed page leaves the previous snapshot available. A connection change invalidates work in flight, and local writes check the connection revision before updating cached rows. Descriptions, comments and incomplete child lists are read on demand from Asana. See [Asana integration](asana-integration.md).

## Outlook boundaries

The Outlook integration runs in Workbench main and uses a Microsoft Entra desktop registration, browser sign-in, a state-checked loopback callback and PKCE. Calendar access starts with delegated read-only scope. Invitation responses use a separate opt-in to delegated write scope and identify the signed-in account. Safe Storage encrypts the refresh credential in the Workbench profile. Calendar summaries, link destinations and access tokens stay in memory. The renderer can read the daily widget snapshot and ask main to open a validated link by event ID. Main shares one refresh at a time and retains the previous snapshot if a page fails. See [Outlook integration](outlook-integration.md).

For invitation responses, main checks the account, cached event ID and Graph change key, then verifies the exact event before it submits the selected action. An encrypted record of the attempt is saved before the write and prevents repeats while the event is actionable. Graph acknowledgment and a calendar-confirmed response are displayed separately. The visible calendar includes upcoming invitations and uses busy events on the default calendar for overlap checks.

The inbox uses a separate encrypted refresh credential and Microsoft Graph delegated scopes for message read-state changes and account identification. Main loads bounded recent and unread summaries from the Inbox folder and exposes them as text. A mailbox action checks the account and cached message ID and patches only the read flag. The visible value changes after Graph returns the same message ID and requested state. The IPC bridge exposes account identity, message summaries and explicit actions for individual messages.

## GitHub boundaries

Workbench main reads the active GitHub CLI credential after the user enables the feed. It sends credentials to GitHub.com’s API and exposes bounded, provider-validated PR summaries through typed IPC. Opening a pull request constructs a GitHub URL from a validated repository and PR number. Account or repository changes clear prior activity. The shell shares the feed across Mission Control, review alerts and matching contextual PR links.

## General chat providers

The chat capability catalogue separates workspace and message context and identifies which composer controls are supported. The Codex adapter retains its workspace and App Server protocol. General-purpose providers expose model discovery and streamed text through a narrow main-process interface. Ollama runs on a fixed loopback address. In-memory general chats use independent IDs and turns and supply only the composer’s selected text history.

## Workspace backup and restore

An online SQLite snapshot and the managed attachment files referenced by that snapshot form the versioned Workbench backup. The archive stores hashes and bounded lengths for each file. Restore stages and validates a new workspace, checks the SQLite schema and attachment inventory, and publishes an atomic profile marker only after confirmation. The application resolves the active workspace root before opening SQLite, project attachments and GitHub repository settings. The previous workspace remains separately available. Provider credentials and sessions use their own profile paths.

## Integration behavior

The initial UI reads a single overview page per active adapter. Dedicated use cases can preserve cursors and expose pagination as providers are added. Provider failure degrades its own response and preserves the remaining overview. Codex capability flags describe features actually exposed by the active adapter, and execution data records its evidence level. Use authoritative runtime events when available and represent missing information as unknown. Demo adapters are injected only by the demo build. An in-memory SQLite database gives the demo the same workspace behavior as local mode. Its synthetic providers have no real destinations or submission actions.

The `PromptTemplate` schema captures metadata, role applicability, detected variables, order, preview preferences and preferred submission behavior. Prompt edits use version guards. The composer can choose any saved template. Work-item Ingest creates and links the first chat for an Asana task. Review, Deliberate and update, and the template picker open for one fixed linked chat. Drafts use the current task and item context. Reordering swaps adjacent positions in one transaction. Templates resolve against typed context once. Missing values remain visible for manual editing. A new draft needs an explicit destination and action before Workbench calls the Desktop link handler. The composer can write a reviewed draft to the clipboard on an explicit click. **Send to Codex** uses a narrow IPC action. Main connects to an explicitly configured loopback App Server, verifies the selected local thread is loaded and idle, then submits one `turn/start` request. The renderer supplies the target UUID and text. Ingest uses a version-checked SQLite update to attach the App Server’s new chat ID only when the ticket is still unlinked. Main starts the intake turn after the link is saved. The operating-system shell and the App Server endpoint stay in main.


## Saved Codex activity

A main-process poll checks explicitly watched IDs while local discovery is enabled. The reader derives turn outcomes from complete saved events and keeps runtime state unknown. Compare-and-set updates deduplicate by watch generation and turn ID. Only the latest new saved result per watched thread is retained. The UI uses a separate query for watches and unread counts. Desktop alerts hide conversation content and skip results written before the current Workbench process launched. The same reader checks linked chats roughly every 15 seconds and keeps only metadata for unchanged files. Pending is inferred from an unmatched root turn start in a recently updated rollout. The work item list uses unacknowledged completion outcomes for its unread and attention indicators.

## Live Codex activity

Main keeps one live App Server connection. A user can start a private child process from Settings, using stdio and a Workbench-owned Codex profile, or supply an explicit localhost WebSocket endpoint at launch. Migration 9 remembers whether to auto-start the private server. Opening or creating a chat subscribes the connection to its events. Each chat has its own bounded transcript, current turn and pending requests in memory. The renderer reads revisioned snapshots for the open chat and lightweight status summaries for work item indicators. Live status takes precedence over inferred pending activity for subscribed chats. Workbench reloads recent history after reconnect and can request earlier turns from Codex. Only links and local organisation are stored in the Workbench database.

Live IPC exposes explicit create, resume, send, steer, stop and response actions. Main validates the thread, active turn, request and allowed decision before submitting. The first intake turn uses the same connection so approval requests remain available after Ingest finishes. Ordinary template sending preserves its existing path for a loaded shared-server chat that Workbench has not opened.

The live composer reads the chat’s model defaults and the provider’s paginated model catalogue. Main validates model, effort and image compatibility before starting a turn. Native pickers run in main. Image selections become chat-bound tokens in memory, and main rechecks the selected files before submitting App Server image inputs. Workspace file selections become paths relative to the chat’s working directory. The renderer sends token IDs and never supplies filesystem paths to the picker or image submission.

Main holds one queued message per live chat in memory. A successful completion event for the recorded turn makes the message eligible to send through the regular turn path. Failure, interruption or a connection loss pauses the queue. An open edit holds the message until the user saves or discards the edit. A submission with an unknown outcome stays available for review and requires a new explicit draft to resend.

The renderer turns transcript Markdown into React elements and skips raw HTML and remote image loading. Find uses the text of rendered, loaded transcript items and covers collapsed tool output. File links request a bounded text preview through main, which resolves the target against the current chat’s working directory and rejects canonical paths outside it. Web links open in the system browser on an explicit click and accept HTTP or HTTPS URLs.

Main reads staged, working-tree, and untracked Git changes scoped to the live chat’s working directory. It invokes Git with literal path arguments and disables optional index writes, filesystem monitor hooks, configured clean filters, and external or text conversion diff drivers. The renderer sends a diff fingerprint and selected row IDs for review feedback. Main reloads the patch, checks the selection, and uses the existing turn submission path for an explicit send.

New chat setup resolves a stored or natively chosen Git folder in main. The renderer chooses a branch reference and observed commit. Main rechecks the reference, creates a separate branch and worktree under Workbench’s app data, and verifies the server opened the chat at that checkout. Migration 10 stores the association by chat UUID. Codex persists its own working directory. Taking a worktree out of service requires an explicit request, an idle chat, the original registered worktree, and a clean checkout including ignored files. Removal preserves the branch.
