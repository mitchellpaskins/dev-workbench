# Workbench

Workbench is a local-first desktop workspace for organising Asana tasks, parallel Codex conversations, and local checklists. It is designed to work alongside the Codex experience in ChatGPT Desktop.

## Run locally

Use Node.js 24 or later and npm. macOS is the initial target.

```sh
npm ci
npm run demo
```

Demo mode starts with two synthetic work items. Edits and settings are available for the duration of the demo session. Use `npm run dev` for the persistent local profile or `npm start` to build and launch the production renderer locally.

The launch commands install the pinned Electron binary when needed. To download it ahead of time, run `npm run install:electron` after `npm ci`. Workbench stores local work items and settings in `workbench.sqlite` under Electron’s `userData` directory.

## Use the local workspace

- Select **New work item** to add notes, tags, a repository, Git branches, pull request references, and a colour. Use **Edit** in the detail panel to update or delete it.
- Link existing Asana tasks and Codex conversations by their scoped identifiers. For a local Codex conversation, use `local` as the host ID. You can also select saved chats directly from an Asana task in Workbench.
- Set **Priority** in a work item, Asana task or Codex chat. Each list has collapsible **High**, **Normal** and **Low** sections as items are assigned to them. The sections remember whether you collapsed them.
- Select **Archive in Workbench** to hide an item from its active list. The sidebar **Archive** lets you search archived items and restore them at their previous priority. Archiving applies to the selected item and keeps its links and original provider record. Archived chats pause Workbench alerts and keep their saved results.
- Search by title, tag, Asana task ID or repository path. Filter for Asana-linked or independent work and set the order within each priority in **Settings**.
- Drag the dividers to resize the panels, or focus a divider and use the arrow keys. **Settings** also lets you reset panel widths and choose a light, dark, or system theme.

## Use Codex and reusable prompts

- Open **Settings** and select **Enable local discovery** to browse compatible saved chats under **Codex conversations**. Workbench reads recent active session files from the local Codex home. **Read history** loads recent text on demand. Live execution status remains unknown.
- Choose a work item and optional role from a conversation’s details to link it. Use **Open in Desktop** to continue the selected conversation, **Copy conversation link** to reuse the link, or **View in Workbench** on a linked work item to return to its saved activity.
- Open **Prompt library** to edit the 12 starter templates or create your own. Work item details show favourite prompts, a searchable picker, and a free-text composer. Review the destination and resolved text before handoff.
- Workbench can open a new unsent draft in Codex Desktop. After sending it there, link the conversation from the catalogue or by ID. For an existing conversation, choose **Copy draft**, open that conversation, and paste the text in Desktop. Direct submission and live approvals require a supported shared backend.

Choose **Watch results** on a local conversation to collect unread saved outcomes while Workbench is running. The macOS Dock badge shows the unread count. Desktop banners also depend on macOS notification permission and the app’s signing. [Electron notifications](https://www.electronjs.org/docs/latest/tutorial/notifications#macos) The catalogue can filter for watched chats and unread results. A finished, failed, or interrupted result describes a recorded turn. For current execution and approvals, use Codex Desktop.

## Connect Asana

Run `npm start`, then open **My Asana tasks**. Select **Open Asana token settings** to visit the Asana developer console. Create a personal access token for Workbench, then select **Connect with token** and paste the token into the macOS password dialog. Use a token allowed by your workspace policy. [Asana personal access tokens](https://developers.asana.com/docs/personal-access-token)

Select **Workspaces to sync** and **Save workspaces**. The task list starts with incomplete tasks. Use **Completion** to show completed tasks or both. Project, status, and due-date filters apply to the local sync results.

Select a task to read its description and acceptance criteria, post comments, change its due date, completion or assignee, and discover sections and editable workflow fields per project. Asana owns the task title, status, due date and other provider fields. **Create work item** adds a local companion using the task’s workspace and task IDs. In **Codex chats**, select and link as many saved chats as you need, with an optional role for each. Linking the first chat also creates a companion if needed.

Add, rename, check off or remove jobs in **Checklist**. An Asana task and its linked Workbench items share one checklist on this Mac. In a connected workspace, **Open task or subtask by ID** gives a subtask its own checklist. If you link an independent work item to Asana, its existing checklist jobs move onto that Asana task’s checklist.

Expand **Edit with Codex** and choose **Copy checklist instructions**. Paste them into a chat that can run local commands. The instructions include the exact checklist reference and commands for editing its jobs. Workbench refreshes the open checklist after local command edits. Todoist is outside this workflow.

Expand **Asana connection** to refresh, clear cached tasks or disconnect. The connection reports the last successful sync and keeps the previous cache when a refresh fails. Task descriptions and comments are fetched on demand. Disconnect removes the saved token and cached Asana records from Workbench. Use Asana’s developer console to revoke the token at the provider.

## Verify

```sh
npm run typecheck
npm run lint
npm test
npm run test:e2e
npm run probe:codex
```

Playwright launches the installed Electron runtime using disposable profiles. The Codex probe requires Git, a compatible `codex` CLI, and permission to bind a loopback port. Set `WORKBENCH_CODEX_BIN` to the executable’s full path if it is outside `PATH`. The probe uses a disposable Codex home and a synthetic local provider with no real account or model credentials.

## Project notes

- [Architecture](docs/architecture.md)
- [Codex integration investigation](docs/codex-integration.md)
- [Asana integration](docs/asana-integration.md)
- [Roadmap](docs/roadmap.md)
- [Decision log](docs/decisions.md)
