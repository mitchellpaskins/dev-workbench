# Asana integration

## Connection

Workbench’s local macOS profile accepts a personal access token through a native password dialog. Main verifies the token with `GET /users/me`, lists the visible workspaces, and stores an encrypted credential associated with the account ID. The ordinary Electron renderer sends a connection action without token fields. An invalid replacement leaves the previous account configured. Disconnect clears the local credential and provider cache. Asana’s developer console handles provider-side revocation. [Personal access tokens](https://developers.asana.com/docs/personal-access-token) · [OAuth requirements](https://developers.asana.com/docs/oauth)

This implementation is for the single-user local desktop profile. A browser session alone supplies no API credential. Asana recommends OAuth for applications acting for users and documents app registration and PKCE for loopback redirects. Organisation policy can restrict token creation. No real account was connected during implementation.

## Sync and cache

- Main requests incomplete assigned tasks from each selected workspace with `assignee=me` and `completed_since=now`. It filters completed records before saving and removes legacy completed rows on upgrade. Marking a task complete removes it from the assigned cache. Pagination uses provider offsets against fixed API routes. Workspace lists refresh alongside task sync. [Assigned tasks](https://developers.asana.com/docs/faq) · [Pagination](https://developers.asana.com/reference/gettasks)
- While Workbench runs, main checks refresh eligibility every five seconds and refreshes successful snapshots about once per minute. User-triggered refresh is also available. Read failures use bounded retry and backoff. HTTP 429 pauses requests according to Retry-After. The app leaves failed writes for the user to reconcile before retrying. [Rate limits](https://developers.asana.com/docs/rate-limits)
- A separate `asana.sqlite` cache stores connection metadata and task summaries. Sync publishes only after all selected task pages have loaded. Disconnect and scope changes cancel in-flight reads and guard cache writes with a connection revision. Task descriptions, acceptance criteria and comments are fetched on demand. Workbench does not persist comment text or task descriptions in that cache.

## Tasks and project workflows

Workbench shows descriptions as text and presents acceptance criteria from a field named **Acceptance Criteria** or a clearly labelled section in the task notes when available. Task status filtering includes actual section names and enum values. Linking a task records the workspace and task IDs and leaves Asana as the owner of the ticket. [Task details](https://developers.asana.com/reference/gettask)

The task panel can post a plain-text comment, change a due date, complete or reopen a task, update its assignee, move it to a section, or change a supported custom field. Workbench loads sections and editable single- and multi-select enum fields per project. It validates choices against fresh project metadata before it writes them. Workbench displays other custom field values as read data when available. [Update a task](https://developers.asana.com/reference/updatetask) · [Task comments](https://developers.asana.com/reference/createstoryfortask) · [Project sections](https://developers.asana.com/reference/getsectionsforproject) · [Project custom fields](https://developers.asana.com/reference/getcustomfieldsettingsforproject)

The cache stores the scoped parent reference and its title when available. The task list nests visible subtasks under parents in the same priority section. The details panel can open a parent and load incomplete children on demand, including children outside the assigned cache. [Subtasks endpoint](https://developers.asana.com/reference/getsubtasksfortask)

## Verification

The integration tests use an isolated SQLite store, a synthetic token vault and a simulated Asana API. The Electron tests exercise the local cache, filters, connection affordance, work item links, and task actions with fixture replies. The live smoke test starts after the user creates an allowed token and selects a workspace in Workbench.

Pasting a task link in the work item inspector resolves its task ID against Asana’s fixed task endpoint. The returned workspace ID determines the scoped link. Older project-context and current task permalinks both work for selected workspaces. [Get a task](https://developers.asana.com/reference/gettask)
