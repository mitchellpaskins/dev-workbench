# Workbench

Workbench is a local-first desktop workspace for organising Asana tasks, parallel Codex conversations, and local checklists. It is designed to work alongside the Codex experience in ChatGPT Desktop.

## Run locally

Use Node.js 24 or later and npm. macOS is the initial target.

```sh
npm ci
npm run demo
```

Demo mode starts with two synthetic work items. Edits and settings are available for the duration of the demo session. Use `npm run dev` for the persistent local profile or `npm start` to build and launch the production renderer locally.

The launch commands install the pinned Electron binary when needed. To download it ahead of time, run `npm run install:electron` after `npm ci`. Workbench stores local work items and settings in a SQLite database within its Electron profile.

### Run or package both products

Run `npm start` for Workbench and `npm run start:study` for The Study in a second terminal. Both can stay open together. Workbench continues to use its existing profile. The Study starts with its own work items, preferences and managed Codex profile. It can read sessions from that profile with local discovery enabled. Asana and shared Codex Desktop handoff are Workbench features.

Run `npm run package:apps` on macOS to create separate app ZIPs under `release/workbench` and `release/study`. Build on Windows to create separate installers. Add `-- --dir` to produce unpacked app bundles for testing. Local Mac builds use ad-hoc signing when Developer ID credentials are unavailable. Rebuilding an ad-hoc app can trigger a fresh Keychain prompt. For regular development use the same `npm start` launcher, and for distribution use a consistent Developer ID identity and verify notarization.

Before updating an existing installation, quit Workbench and keep a local copy of its complete profile directory. On macOS it is normally `~/Library/Application Support/Workbench`. On rollback, quit the app and restore the snapshot to the same path, keeping the newer copy separately. An encrypted Asana token may require signing in again if macOS treats the new build as a different Keychain identity. Keep Git worktree paths in place and check that independent linked folders are available.

## Back up or move Workbench

Use **Settings → Workspace backup** to export a transferable workspace file or restore one. Workbench keeps your previous workspace available to switch back to. [Backup and restore guide](docs/workspace-backup.md)

## Use the local workspace

- Select **New work item** to add notes, tags, a repository, Git branches, pull request references, and a colour. Use **Edit** in the detail panel to update or delete it.
- Link existing Asana tasks and Codex conversations by their scoped identifiers. For a local Codex conversation, use `local` as the host ID. You can also select saved chats directly from an Asana task in Workbench.
- Set **Priority** in a work item, Asana task or Codex chat. An Asana task and its linked work items share the same priority. Each list has collapsible **High**, **Normal** and **Low** sections as items are assigned to them. The sections remember whether you collapsed them.
- Select **Archive in Workbench** to hide an item from its active list. The sidebar **Archive** lets you search archived items and restore them to the current priority section. Archiving applies to the selected item and keeps its links and original provider record. Archived chats pause Workbench alerts and keep their saved results.
- Search by title, tag, Asana task ID or repository path. Filter for Asana-linked or independent work and set the order within each priority in **Settings**.
- Use the navigation rail to switch sections. The contextual sidebar holds the list for the selected section, and the centre shows the selected item or chat. Click the sidebar toggle to make more space. **Mission Control** opens on the right with chat activity and connection status.
- Drag the two panel dividers to resize them, or focus a divider and use the arrow keys. Both panel widths and visibility are remembered for the current app. On narrow windows Mission Control opens over the workspace. **Settings** lets you reset panel widths and choose a light, dark, or system theme.
- The workspace tabs keep views open during the current app session. Use the back and forward buttons to revisit them. With a tab focused, use the arrow keys to switch tabs or Delete to close it.

## Mission Control and Needs Attention

Open **Settings → Customize widgets** to show, hide and reorder widgets. Select a widget heading in Mission Control to collapse or expand it. Running chats, outstanding alerts and service connections are available in both apps. Workbench also shows overdue Asana work and deadlines in the next seven days. Each app saves its own layout.

Open **Needs Attention** for Codex approvals and questions, queued follow-ups that need review, failures, unread replies and Asana deadlines that are due today or overdue. **Acknowledge** moves an alert to the Acknowledged filter. The original approval, question or task stays available for you to act on. **Restore alert** brings it back while the source is still current.

Press **⌘K** on macOS or **Ctrl+K** on Windows to open the command palette. Search project and Work Item titles, available chats, assigned Asana tasks, or workspace views. Use the arrow keys and Enter to open a result.

## Use Projects

Choose **Projects → New project** in Workbench or The Study. A project can start with just a name. Add a description, tags, notes and a checklist as needed. **Modules** lets you show, hide and reorder sections, including the journal and repositories. **Pin project** puts it at the top of the project list.

Link an existing Work Item from the project’s **Work items** module. A Work Item can belong to one project, and its details link back to that project. In **Chats**, choose an existing local chat, paste a Codex chat link, or create a chat when the App Server is available. Opening a linked chat uses its existing workspace tab.

Use **Copy attachment** to keep a file copy in the app’s profile. **Link file**, **Link folder** and **Add repository** keep a path to the original. **Reveal** opens the file manager at the saved resource. Project web links open in the system browser.

Archive a project to keep it in the **Archived** group for later. Restore it there to edit it again. Permanent deletion removes the project, notes, checklist, and managed attachment copies. Its Work Items, Codex chats and original files remain available.

## Use Codex and reusable prompts

- Open **Settings** and select **Enable local discovery** to browse compatible saved chats under **Codex conversations**. Workbench refreshes recent sessions from the local Codex home while it is open and hides automatic Guardian review sessions. **Read history** loads recent text on demand. Live execution status remains unknown.
- Choose a work item and optional role from a conversation’s details to link it. Use **Continue in Desktop** for handoff, **Copy conversation link** to reuse the link, or **View in Workbench** on a linked work item to return to its saved activity.
- Open **Prompt library** to edit the 12 starter templates or create your own. **Use template** opens the composer with an optional work item context and a dropdown of saved prompts. In **Work items → Codex conversations**, each chat has **Review**, **Deliberate and update**, and **Choose a prompt**. The composer keeps that chat selected and uses the work item’s notes, repository and available Asana details.
- Workbench can open a new unsent draft in Codex Desktop. After sending it there, link the conversation from the catalogue or by ID. For an existing conversation, choose **Copy draft**, open that conversation, and paste the text in Desktop. Direct submission is available for chats already open on a configured local App Server.

Choose **Watch results** on a local conversation to collect unread saved outcomes while Workbench is running. The macOS Dock badge shows the unread count. Desktop banners also depend on macOS notification permission and the app’s signing. [Electron notifications](https://www.electronjs.org/docs/latest/tutorial/notifications#macos) The catalogue can filter for watched chats and unread results. Workbench also tracks newly recorded activity for linked local chats and highlights their work items. Yellow means a recently saved turn has no recorded ending, blue means an unread response, and orange means an unread failed or interrupted turn. The sidebar shows one dot per status across active work items. Use **Mark as read** to clear a result in Workbench. A finished, failed, or interrupted result describes a recorded turn. For current execution and approvals, open the live chat on its configured server or use Codex Desktop for Desktop-owned chats.

## General chats

Run Ollama with a local text model, then choose **Chats → New Ollama chat**. [Ollama chat setup and context controls](docs/general-chats.md)

## Live Codex chat

Choose **Chats → New Codex chat** to start an in-app chat. On first use, Workbench helps you start its private Codex server and complete sign-in. Once connected, choose **New Codex chat** again to open the live composer.


Open **Settings → Codex App Server → Start Codex server**. Workbench finds an installed Codex CLI or the CLI bundled with ChatGPT Desktop on macOS. If prompted, choose **Sign in with ChatGPT** and finish in your browser. Workbench runs the server privately, keeps a separate Codex profile in Workbench’s app data, and starts the server again when you reopen the app. **Stop Codex server** also turns off automatic start.

If you already run a shared server, continue launching Workbench with `WORKBENCH_CODEX_APP_SERVER`. That explicit localhost endpoint takes precedence over the private server. Chats stay with the Codex profile used to create them. The shared-server WebSocket transport is experimental. [OpenAI Docs for App Server](https://learn.chatgpt.com/docs/app-server)

For the optional manual setup, use the same dedicated Codex home in each command. Sign in once with the first command, then leave the server running in that terminal.

```sh
CODEX_HOME="$HOME/.codex-workbench" codex login
CODEX_HOME="$HOME/.codex-workbench" codex app-server --listen ws://127.0.0.1:4500
```

In a second terminal, build and launch Workbench from this folder.

```sh
npm run build
CODEX_HOME="$HOME/.codex-workbench" WORKBENCH_CODEX_APP_SERVER=ws://127.0.0.1:4500 npm start
```

Under **Work Items → Codex conversations**, choose **New Codex chat** to start and link a chat, or **Open live chat** beside a linked chat. The **Chats** rail button also lets you start or open chats. A live Codex chat uses one workspace tab regardless of where you opened it. Change tabs while a turn runs and return to the same draft, approvals and queued message. Replies and tool activity update during the run. You can steer or stop a turn, answer questions, and respond to command and file-change approvals. Reopen a linked chat after restarting Workbench to read history and continue on the configured server. Approval availability after reconnect depends on the server.

Press **Enter** to send a chat message and **Shift+Enter** to insert a new line. In the Codex composer, choose a **Model** and **Reasoning effort** from the options offered by the chat’s server. Changes take effect when you send a new turn and become that chat’s defaults. Use **Attach images…** for PNG, JPEG or WebP, up to eight images totalling 20 MB. **Reference files…** inserts workspace-relative paths into your draft for Codex to read as needed. Drafts and attachments stay with their chat when you switch chats during the Workbench session.

A new chat from an Asana-linked work item starts with that task or subtask’s ID in the editable draft. For custom Codex skills, add a `SKILL.md` under `~/.agents/skills/<skill-name>/` for your user or `.agents/skills/<skill-name>/` in the chat’s repository. [Codex skills setup](https://learn.chatgpt.com/docs/build-skills)

While a turn is running, **Queue for next turn** holds one follow-up for that chat, including any attached images. Workbench sends it after the current turn succeeds, even if you have switched to another chat. You can edit the queued text or remove the message before it sends. Editing holds the message until you save or discard the edits. A failed or stopped turn pauses the queue for review. **Send queued message** sends a paused follow-up once the chat is idle. Queues are kept in memory for the current Workbench App Server session.

Live transcripts render Markdown and give fenced code blocks a **Copy code** button. Use **Find in chat** or **⌘F** to search loaded messages and tool output. **Load earlier turns** adds those turns to the search. Workspace references such as `src/main/index.ts:20` open a read-only preview at that line. Previews support UTF-8 text files up to 2 MiB inside the chat’s working directory.

Use **Changes** in a live chat to review uncommitted Git changes beside the transcript. Choose a staged, working-tree, or untracked file to inspect its diff. Click a new line number to open the working file when it matches that side of the diff. Select one or more additions or deletions, write a **Review comment**, and choose **Send feedback** to send the selected lines and their context to the same idle chat. **Add feedback to draft** lets you review, steer, or queue the message yourself. Workbench checks that the diff still matches your selection before sending or preparing the draft. Chats sharing a checkout see the same workspace changes.

When a work item has a Git checkout, **New Codex chat** lets you use that checkout or choose a **Base branch** and create an isolated worktree. **New worktree chat…** lets you choose a Git folder for a standalone chat or a work item without a checkout. Workbench starts a separate local branch at the selected commit, leaves your original checkout and uncommitted changes in place, and shows the new branch and directory in the chat. Branch choices include local and locally available remote-tracking branches. A worktree chat reopens in its own checkout, and prompt templates use that chat’s path and branch. Ingest keeps its existing repository-path option.

Use **Isolated worktree → Remove clean worktree** when the chat is idle. Workbench refuses to remove a checkout containing changes, untracked or ignored files, or a detached HEAD. Git keeps the branch and its commits. Workbench retains a checkout if chat creation cannot be confirmed and shows the directory so you can recover it.

The **Codex conversations** catalogue also supports standalone live chats and **Open by link**. Enable local discovery in Settings to browse recent saved chats.

### Workbench panel in Codex Desktop

The local Workbench plugin previews a sample **Review** prompt in a Codex conversation panel and can ask the host to send it in that chat. It requires no Workbench-managed Codex server. [Install and test the panel](docs/codex-panel.md)

### Continue in Codex Desktop

Choose **Continue in Desktop** beside a linked conversation, in the catalogue, or in a live chat. Finish any active turn and clear any queued follow-up first. If Workbench finds the same saved chat in Desktop’s local profile, choose **Open same chat**. [Desktop deep links](https://learn.chatgpt.com/docs/app/commands#deep-links)

For a chat in Workbench’s private profile, enter an optional next action and choose **Save transcript and open draft**. Choose where to save the Markdown file. It includes available transcript text, the Asana task and checklist for a linked work item, and the chat’s checkout and branch when available. Large transcripts may be excerpted. Images are listed by name when available. Desktop opens an unsent draft with the local transcript path and uses the original checkout when it still exists. **Copy Desktop draft** is available after saving.

Once you send the draft in Desktop, copy the new chat link and paste it under **Link a Desktop chat to this work item**. Both chats then appear on the original work item.

Use **Choose a prompt** on a linked chat, select a saved template, then click **Send to Codex**. The standalone **Prompt library → Use template** also supports choosing a destination. Workbench confirms when it receives a turn ID. Open the chat to follow the turn. If delivery is unconfirmed, check the transcript before sending again.

## GitHub activity

Enable GitHub activity in Settings to see open pull requests and review requests in Mission Control. Archived repositories are skipped automatically. [GitHub setup](docs/github-integration.md)

## Apple Mail and Calendar on a Mac

In Mission Control, use the accounts already synced to Apple Mail and Apple Calendar. [Mac setup](docs/mac-office.md)

## Gmail and Google Calendar

Connect your Google account in Mission Control to see today’s timeline, respond to today’s invitations, and preview unread Gmail messages. Switch to Recent to include read messages. On Mac, choose your inbox and calendar data sources in Settings. [Google setup and verification](docs/google-integration.md)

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

Playwright launches the installed Electron runtime using disposable profiles. The macOS product smoke test also uses Chromium’s mock Keychain for packaged launches. The Codex probe requires Git, a compatible `codex` CLI, and permission to bind a loopback port. Set `WORKBENCH_CODEX_BIN` to the executable’s full path if it is outside `PATH`. The probe uses a disposable Codex home and a synthetic local provider with no real account or model credentials.

## Project notes

- [Architecture](docs/architecture.md)
- [Codex integration investigation](docs/codex-integration.md)
- [Asana integration](docs/asana-integration.md)
- [Roadmap](docs/roadmap.md)
- [Decision log](docs/decisions.md)
