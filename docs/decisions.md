# Decision log

## 001 · Keep Codex Desktop integration capability-gated

Desktop runs an App Server child process on the inspected installation. The CLI daemon check did not find a managed control endpoint for that process. Keep the protocol experiment outside production, use documented Desktop navigation as the first handoff, and require a supported backend with verified ownership before generating new turns for externally managed threads. See [the investigation](codex-integration.md).

## 002 · Use built-in SQLite and transactional migrations

Node and Electron provide `node:sqlite`. This avoids a separate native module and Electron ABI rebuilds. A single WorkItem document keeps links and local metadata atomic while access is by ID and recency. Migrations provide a path to normalized tables as query patterns emerge.

## 003 · Keep development fixtures opt-in

`npm run demo` selects synthetic adapters and a disposable in-memory SQLite database through a development build flag. Standard and production builds use disconnected adapters. The renderer can show identical data shapes, while connection states and capability flags accurately reflect the chosen adapters.

## 004 · Keep IPC action-specific

Main checks the sender and validates inputs and outputs for the overview, work item save, work item deletion and preferences actions. Provider integrations, credentials and filesystem access stay in main.


## 005 · Save scoped links while offline

Work item links are entered by provider scope and record ID until discovery adapters are implemented. The workspace displays the saved ID when provider metadata is unavailable. Work item edits and deletes require the version the editor loaded, keeping a later save safe when another window or process changes the same item.


## 006 · Separate recorded Codex activity from live execution

Use an opt-in, bounded read-only catalogue of compatible local Codex JSONL files. Treat file modification times as recorded activity and leave live status unknown. Show recent user and assistant text on demand without saving it to Workbench. Native handoff uses fixed Desktop link routes on explicit user actions.

## 007 · Keep reusable prompts independent of transport

Store editable templates and their order in SQLite. Resolve variables in a single pass and show unavailable data in the composer. Immediate submission remains a template preference for a future verified transport. New Desktop drafts use the native composer. Existing conversations can be opened by ID and the user can copy the prepared prompt there.


## 008 · Use a local Asana token and apply provider changes explicitly

The single-user macOS build accepts an Asana personal access token in a native password prompt. Main validates and encrypts the token with Safe Storage. Asana recommends OAuth for applications acting for users. Distribution would require a registered OAuth application and a secure exchange design. Cache summaries locally and keep task management actions explicit and provider-owned. See [Asana integration](asana-integration.md).


## 009 · Notify for saved outcomes with explicit watch opt-in

Poll the saved activity of watched local conversations from main while Workbench is running. Accept compatible terminal events and keep recorded outcomes separate from current execution. Retain the latest outcome and unread state across restarts. Group multiple new observations in one privacy-preserving notification. The user can copy a draft or link explicitly.


## 010 · Keep daily organisation in Workbench

Asana remains authoritative for task fields and Codex remains authoritative for chats. Store Workbench priority, archive and checklist data locally. Preserve scoped IDs, links and provider records when archiving. Share one checklist between an Asana task and its Workbench companions. Expose job-level edits through the desktop UI and a local command for Codex. Preserve legacy Todoist references in existing data.

## 011 · Run a private Codex App Server after opt-in

Use the Codex CLI’s stdio transport and give the child a dedicated Codex home and default working directory. Codex handles browser OAuth and stores its credentials in the OS keyring. Workbench sees account status and a validated browser destination through the protocol. An explicit localhost WebSocket configuration continues to use the external server and its profile.

## 012 · Isolate Workbench and The Study at startup

Keep the existing Workbench profile path to preserve the database, Codex credential namespace and absolute worktree paths. Give The Study a fresh profile with a distinct packaged product identity. Gate work integrations in main, including Desktop session discovery and handoff. A Study-to-Desktop transfer can be designed later as an explicit user action.
