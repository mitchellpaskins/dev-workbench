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
- Set **Priority** in a work item, Asana task or Codex chat. An Asana task and its linked work items share the same priority. Each list has collapsible **High**, **Normal** and **Low** sections as items are assigned to them. The sections remember whether you collapsed them.
- Select **Archive in Workbench** to hide an item from its active list. The sidebar **Archive** lets you search archived items and restore them to the current priority section. Archiving applies to the selected item and keeps its links and original provider record. Archived chats pause Workbench alerts and keep their saved results.
- Search by title, tag, Asana task ID or repository path. Filter for Asana-linked or independent work and set the order within each priority in **Settings**.
- Drag the dividers to resize the panels, or focus a divider and use the arrow keys. **Settings** also lets you reset panel widths and choose a light, dark, or system theme.

## Use Codex and reusable prompts

- Open **Settings** and select **Enable local discovery** to browse compatible saved chats under **Codex conversations**. Workbench refreshes recent sessions from the local Codex home while it is open and hides automatic Guardian review sessions. **Read history** loads recent text on demand. Live execution status remains unknown.
- Choose a work item and optional role from a conversation’s details to link it. Use **Open in Desktop** to continue the selected conversation, **Copy conversation link** to reuse the link, or **View in Workbench** on a linked work item to return to its saved activity.
- Open **Prompt library** to edit the 12 starter templates or create your own. **Use template** opens the composer with an optional work item context and a dropdown of saved prompts. In **Work items → Codex conversations**, each chat has **Review**, **Deliberate and update**, and **Choose a prompt**. The composer keeps that chat selected and uses the work item’s notes, repository and available Asana details.
- Workbench can open a new unsent draft in Codex Desktop. After sending it there, link the conversation from the catalogue or by ID. For an existing conversation, choose **Copy draft**, open that conversation, and paste the text in Desktop. Direct submission is available for chats already open on a configured local App Server.

Choose **Watch results** on a local conversation to collect unread saved outcomes while Workbench is running. The macOS Dock badge shows the unread count. Desktop banners also depend on macOS notification permission and the app’s signing. [Electron notifications](https://www.electronjs.org/docs/latest/tutorial/notifications#macos) The catalogue can filter for watched chats and unread results. Workbench also tracks newly recorded activity for linked local chats and highlights their work items. Yellow means a recently saved turn has no recorded ending, blue means an unread response, and orange means an unread failed or interrupted turn. The sidebar shows one dot per status across active work items. Use **Mark as read** to clear a result in Workbench. A finished, failed, or interrupted result describes a recorded turn. For current execution and approvals, use Codex Desktop.

## Send directly to a shared Codex App Server

The **Send to Codex** action works with an opted-in localhost App Server and a chat already open and idle on that server. Ordinary Desktop chats still use draft handoff. The App Server WebSocket transport is experimental. [OpenAI Docs for App Server](https://learn.chatgpt.com/docs/app-server)

To try a separate local setup alongside Desktop, use the same dedicated Codex home in each command. Sign in once with the first command, then leave the server running in that terminal.

```sh
CODEX_HOME="$HOME/.codex-workbench" codex login
CODEX_HOME="$HOME/.codex-workbench" codex app-server --listen ws://127.0.0.1:4500
```

In a second terminal, open a Codex chat on that server and send an initial message so Workbench can discover the chat.

```sh
CODEX_HOME="$HOME/.codex-workbench" codex --remote ws://127.0.0.1:4500
```

In a third terminal, run this from the Workbench folder. Enable local discovery in Settings to find chats saved by this server.

```sh
CODEX_HOME="$HOME/.codex-workbench" WORKBENCH_CODEX_APP_SERVER=ws://127.0.0.1:4500 npm start
```

Use **Choose a prompt** on a linked chat, select a saved template, then click **Send to Codex**. The standalone **Prompt library → Use template** also supports choosing a destination. Workbench confirms when it receives a turn ID. Use the chat’s owning client for turn progress and approvals. If delivery is unconfirmed, check that chat before sending again.

## Connect Asana

Run `npm start`, then open **My Asana tasks**. Select **Open Asana token settings** to visit the Asana developer console. Create a personal access token for Workbench, then select **Connect with token** and paste the token into the macOS password dialog. Use a token allowed by your workspace policy. [Asana personal access tokens](https://developers.asana.com/docs/personal-access-token)

Select **Workspaces to sync** and **Save workspaces**. Workbench syncs incomplete assigned tasks about once a minute while it runs. Project, status, and due-date filters apply to the sync results. Subtasks nest under visible parents within the same priority section. Other subtasks keep a parent label, and **Incomplete subtasks** in the task details loads children on demand.

Select a task to read its description and acceptance criteria, post comments, change its due date, completion or assignee, and discover sections and editable workflow fields per project. Asana owns the task title, status, due date and other provider fields. **Create work item** adds a local companion using the task’s workspace and task IDs. In **Codex chats**, select and link as many saved chats as you need, with an optional role for each. Linking the first chat also creates a companion if needed.

For a work item without an Asana task, paste the copied task or subtask link into **Asana ticket → Asana task link** and choose **Link Asana task**. Workbench resolves the task using the connected account and its selected workspaces.

**Ingest** appears on a work item whose Asana ticket has no linked chats. Review the intake prompt, then click **Create and link chat**. Workbench creates a chat on the configured shared App Server, attaches its returned ID to the work item, and starts the intake turn. If the turn is declined or unconfirmed, the chat stays linked. Use that chat’s **Review**, **Deliberate and update**, or **Choose a prompt** for follow-up turns.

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
