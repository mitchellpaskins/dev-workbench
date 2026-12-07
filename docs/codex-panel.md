# Workbench panel for Codex Desktop

This prototype opens beside a Codex conversation and previews a sample review prompt. **Send review prompt** asks Codex to send that text as a user message in the current conversation. The panel uses a local MCP process to serve its interface. It does not require Workbench to be running or connect to Workbench’s Codex App Server. The sample uses no Asana data or saved prompts.

## Install the preview

From the Workbench checkout, with Node.js 24 and Codex available in your terminal, run these commands:

```sh
npm install
npm run build:codex-panel
codex plugin marketplace add "$PWD/release/codex-panel-marketplace"
codex plugin add workbench-panel@workbench-local
```

The generated marketplace is under `release/codex-panel-marketplace`. Its MCP configuration uses the Node executable that built the package, so Codex Desktop can start it from Finder. The installed Codex build passed the documented plugin-root placeholder through literally, so this preview also uses an absolute path to its server bundle. Build on the computer where you plan to use it and keep the generated marketplace in place.

Open Codex Desktop. Refresh or reopen it if **Workbench** does not appear in its Plugins settings. Enable the plugin for a disposable local Codex conversation. Open **Workbench** from the conversation’s side panel. If the host offers MCP Apps inline, you can also ask Codex to open the Workbench panel. [Local plugin installation](https://developers.openai.com/plugins/build/plugins#install-a-local-plugin-manually) · [Conversation panel extensions](https://developers.openai.com/plugins/build/extensions)

## Check the result

Confirm that the displayed sample text is suitable for the chat, click **Send review prompt** once, and look for one new user message with that text in the same conversation. The panel disables the button when the host accepts the request or delivery is uncertain. If you see a delivery warning, check the conversation before reopening the panel and trying again.

A disposable profile on the installed Codex build verifies local marketplace installation, MCP startup, and discovery of the conversation panel entry point. The Electron fixture exercises the packaged MCP resource and confirms that a single explicit action sends exactly one request through the conversation bridge. The signed-in Codex Desktop panel and delivery to a native conversation still need verification. If that build does not expose panel messaging, the prototype reports that in the panel when it can open.
