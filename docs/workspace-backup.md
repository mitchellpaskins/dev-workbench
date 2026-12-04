# Back up and restore Workbench

Open **Settings → Workspace backup → Export workspace backup** and choose a location for the `.workbench-backup` file. The backup contains a consistent snapshot of work items, projects, notes, journals, checklists, prompts, priorities, archive state, preferences, and copied project attachments. It also carries your GitHub repository selection. The backup contains readable workspace data, so store it privately.

On the destination machine, install a current Workbench build and choose **Settings → Workspace backup → Restore workspace backup**. Choose the file and confirm **Switch and restart** after reviewing its item, project, and attachment counts. Workbench validates the archive and prepares a separate workspace before switching to it. Use **Switch to previous workspace** in the same settings panel to reopen the workspace you were using before the restore. Each switch keeps both workspaces.

The archive carries reference links to Asana tasks, Codex chats, repositories, and files that were linked by path. Sign in separately to your integrations and update linked paths if they differ on the new machine. Codex transcripts and checkouts, provider credentials and caches, and Ollama session chats are managed separately. GitHub activity can be enabled under the new machine's signed-in account.

Online backup keeps the workspace database usable during export. If a copied project attachment is missing, move or restore that file before retrying. Version 1 accepts archives up to 2 GB and matches restored attachments to their saved project records.
