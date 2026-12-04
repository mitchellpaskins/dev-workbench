# General chats in Workbench

Open **Chats → New Ollama chat** to start a standalone conversation. Run Ollama with its standard local endpoint and install a suitable text model. Workbench lists models already installed in Ollama. Select a model and send a message to start a streaming reply. Use **Stop reply** to interrupt a turn. [Install Ollama](https://docs.ollama.com/quickstart)

**Include recent messages** controls whether Workbench sends recent completed turns from this chat with the next message. Clear it to send the current message by itself. Stopped and failed replies are displayed in the transcript and excluded from follow-up context. The general composer sends text from the selected chat to Ollama, with no workspace or tool permissions.

General chats remain available in **Chats** while Workbench runs, even after you close a tab. Workbench keeps these transcripts in memory for the current session. Use **Remove chat** to clear one before exiting. Codex development chats continue to offer model and reasoning effort selection in the connected live composer.

## Provider boundary

Main connects to Ollama at `127.0.0.1:11434`. It discovers installed tags and checks the selected model’s manifest before sending messages. It excludes cloud-tagged models and models Ollama identifies as remote. Main bounds response size and context and aborts the stream on stop or app exit. The renderer calls typed IPC for chat, model and session actions. [Model discovery](https://docs.ollama.com/api/tags), [model details](https://docs.ollama.com/api/show), and [streamed chat](https://docs.ollama.com/api/chat).
