<div align="center">

<img src="build/icon.png" width="88" alt="Jev Duo" />

# Jev Duo

**An open-source desktop agent client for System Duo (vLLM Semantic Router), TypeSafe Jev and your own model pool.**

One chat can move between a vision model, a video model and a text model.<br/>
Every follow-up sees what was said before; images and videos are never resent.

English · [简体中文](README.zh-CN.md)

<img src="docs/images/chat-light.png" width="860" alt="Jev Duo chat with routing details" />

</div>

## Features

- **Three backends, one window.** Switch per chat between hosted or self-hosted **System Duo**, **TypeSafe Jev** and a **local pool** of OpenAI-compatible models.
- **Routing you can see.** Each answer shows the model that served it. On System Duo, the decision and trace from the semantic router's `x-vsr-*` headers are one click away.
- **Capability-aware model pool.** Each model declares the inputs it reads (text, image, video) and a text budget. A turn only goes to models that can read its attachments, and the router or Jev picks among them.
- **Multimodal history that stays light.** Earlier images and videos are replaced by a short note in later requests, so a text model can answer a follow-up about a chart.
- **Everything you expect from a chat client.** Streaming with stop, regenerate, edit-and-resend, Markdown with tables and highlighted code, drag-and-drop or paste attachments, chat search, pin, rename, export to Markdown, and keyboard shortcuts.
- **Web search built in.** Models can search the web and read pages out of the box (Bing or DuckDuckGo with no key, or Tavily, Brave and SearXNG), so "what's the weather in Beijing" just works.
- **Files and commands built in.** `read_file`, `write_file`, `edit_file`, `list_directory`, `find_files`, `search_files` and `run_command`, the toolset most open-source agents ship. They only reach the working folder you pick; reading runs freely, writing and commands ask first.
- **Tools over MCP.** Connect any [Model Context Protocol](https://modelcontextprotocol.io) server, local (stdio) or remote (Streamable HTTP), and models can call its tools: search, files, databases, your own APIs. Each call shows its arguments and result, and asks for your approval first unless you trust the server.
- **Assistants.** Named system prompts you pick per chat.
- **Typed decisions.** Ask System One a choice or yes/no question and get a structured answer.
- **Private by default.** Conversations live in a local SQLite archive (`~/.jev-duo`). API keys are encrypted with the OS keychain and never reach the web view.
- **English and Simplified Chinese**, light and dark themes.

| Dark, Simplified Chinese | Settings |
| --- | --- |
| <img src="docs/images/chat-dark-zh.png" alt="Dark theme in Chinese" /> | <img src="docs/images/settings.png" alt="Backend settings" /> |

## Download

Get the installer for your system from [Releases](https://github.com/yiminghub2024/jev-duo-agent/releases):

| System | File |
| --- | --- |
| macOS 12+ (Apple silicon or Intel) | `JevDuo-<version>-mac-arm64.dmg` / `-x64.dmg` |
| Windows 10/11 (x64 or Arm) | `JevDuo-<version>-win-x64.exe` / `-arm64.exe` |
| Linux | `.AppImage` or `.deb` |

Unsigned builds show a warning on first launch. On macOS, right-click the app and choose **Open**.

**Updates.** The app checks GitHub Releases at launch and every six hours, and you can check by hand in **Settings → About**. On Windows and Linux (AppImage or deb) the new version downloads in the background and installs when you restart. macOS only installs updates into a signed app, so unsigned macOS builds show the new version with a link to download it.

## Version history

| Version | Date | What changed |
| --- | --- | --- |
| [1.0.8](https://github.com/yiminghub2024/jev-duo-agent/releases/tag/v1.0.8) | 2026-12-19 | Windows build of 1.0.7's file tools (file paths shown with forward slashes). |
| [1.0.7](https://github.com/yiminghub2024/jev-duo-agent/releases/tag/v1.0.7) | 2026-12-19 | **Built-in file and command tools**: read, write, edit, list, find and search files, and run shell commands, inside a working folder you choose. |
| [1.0.6](https://github.com/yiminghub2024/jev-duo-agent/releases/tag/v1.0.6) | 2026-12-18 | **Automatic updates every hour**: new versions download in the background and a prompt restarts into them with one click. Switch it off in Settings → About. |
| [1.0.5](https://github.com/yiminghub2024/jev-duo-agent/releases/tag/v1.0.5) | 2026-12-18 | **Built-in web search and page reading** with no setup, and a "No tools" hint in the composer when nothing is connected. |
| [1.0.4](https://github.com/yiminghub2024/jev-duo-agent/releases/tag/v1.0.4) | 2026-12-18 | **Always allow** for tool calls: one click on the approval card, or a switch in Settings, runs every later tool call without asking. |
| [1.0.3](https://github.com/yiminghub2024/jev-duo-agent/releases/tag/v1.0.3) | 2026-12-18 | **MCP tool calling.** Connect local or remote MCP servers; models call their tools with per-call approval, and routing prefers models that support function calling. |
| [1.0.2](https://github.com/yiminghub2024/jev-duo-agent/releases/tag/v1.0.2) | 2026-12-17 | **In-app updates**, and a clear error when TypeSafe Jev is added as a pool model (it routes, it doesn't write replies). |
| [1.0.1](https://github.com/yiminghub2024/jev-duo-agent/releases/tag/v1.0.1) | 2026-12-17 | TypeSafe Jev explained as a System One router that picks among your chat models; its connection test fixed. |
| [1.0.0](https://github.com/yiminghub2024/jev-duo-agent/releases/tag/v1.0.0) | 2026-12-17 | First cross-platform release: one desktop app for macOS, Windows and Linux with three backends, visible routing, multimodal history and a local archive. |

## Quick start

1. Open **Settings → Backends**.
2. Paste a System Duo API key from [app.vllm-sr.ai](https://app.vllm-sr.ai/docs), or point the base URL at your own [semantic-router](https://github.com/vllm-project/semantic-router) deployment.
3. Start a chat. Use the header to change backend or model at any time.

For **TypeSafe** or **Local**, add your models in **Settings → Model pool**: an alias, base URL (usually ending in `/v1`), model ID, a short description the router reads, the inputs the model accepts and its text budget. A local router is optional. Without one, pick a model by hand or keep a single eligible model.

## The three backends

| Backend | Who picks the model | Who answers |
| --- | --- | --- |
| **System Duo** | The semantic router behind `vllm-sr/auto` | The model the router selected. The client sends `X-Vsr-Debug: true` and shows `x-vsr-selected-model`, `x-vsr-selected-decision` and `x-vsr-trace`. |
| **TypeSafe Jev** | `jev-latest` (a System One model on `POST /systemone`) makes a Choice among your eligible models. Jev itself never writes replies, so add at least one chat model to the model pool. | Your OpenAI-compatible model |
| **Local pool** | Your System One endpoint (`/systemone`) or a chat model that returns one alias | Your OpenAI-compatible model |

All calls use public APIs only: Chat Completions (streaming over SSE) and System One.

## Tools (MCP)

Web search (`web_search`) and page reading (`fetch_page`) are built in and on by default. Choose the search provider under **Settings → Tools**. Page reading refuses addresses on your computer and local network.

Open **Settings → Tools (MCP)** and add a server, or paste the `mcpServers` JSON that most MCP server READMEs give:

```json
{
  "mcpServers": {
    "filesystem": { "command": "npx", "args": ["-y", "@modelcontextprotocol/server-filesystem", "~/Documents"] },
    "docs": { "url": "https://example.com/mcp", "headers": { "Authorization": "Bearer …" } }
  }
}
```

<img src="docs/images/tools-approval.png" alt="A tool call waiting for approval" width="720">

- Tools are offered to System Duo (the semantic router passes them to the model it selects) and to pool models with **Tool calling** turned on.
- Environment values and headers are encrypted with the OS keychain like API keys.
- A server that fails to start is reported above the answer and skipped; the chat still works.
- Servers start when first needed and stop when the app quits.

## How a turn is built

1. Models that can't read this turn's attachments, or whose text budget is too small, are filtered out.
2. With more than one candidate, the decision service picks one from the allowed aliases. It sees only this turn's text, attachment kinds and a short excerpt of the last two turns.
3. Complete question-and-answer pairs are added from newest to oldest until the model's text budget is reached. Earlier attachments become `[Earlier attachments: image]`.
4. If MCP servers are on and the chosen model supports tool calling, their tools are offered as functions. The model may call tools for up to 8 rounds; each call waits for your approval unless the server is trusted, and its result (text only, capped at 16 KB) goes back to the model. When tools are on, the router only chooses among pool models marked for tool calling, if any can take the turn. Later turns get a short `[Tools used: …]` note instead of the raw results.
5. Only a complete answer is committed, in one SQLite transaction, with the backend, served model and routing headers. Media is deduplicated by SHA-256. A stopped or failed request leaves nothing behind.

## Command line and OpenClaw

The same core ships as a CLI and an [OpenClaw](https://github.com/openclaw/openclaw) plugin, sharing the desktop app's archive.

```sh
npm ci
export VLLM_SR_API_KEY=...
node cli.js ask "Which month sold the most?" --session report --file sales.png
node cli.js ask "Turn that into one sentence" --session report
node cli.js decide examples/decision.json --backend typesafe
node cli.js history --session report

# As an OpenClaw plugin
openclaw plugins install --link . && openclaw plugins enable jev-duo-agent
openclaw jev --help
```

Use `--backend local --config config.local.json` with a copy of [`examples/models.json`](examples/models.json) for a self-hosted pool. `JEV_BACKEND`, `JEV_CONFIG` and `JEV_DATA_DIR` set defaults.

## Development

Requires Node.js 22.16 or newer.

```sh
npm ci
npm run dev          # Electron with live reload
npm run preview:web  # the interface in a browser with sample data, no backend
npm test             # core, desktop service and CLI tests against a local HTTP fixture
npm run typecheck
npm run dist         # installers for the current OS in release/
```

```
src/            core: routing, history budget, SQLite archive, SSE reader (shared by CLI and app)
app/main/       Electron main process: IPC, settings store with OS-encrypted keys
app/preload/    the only bridge between the window and the main process
app/renderer/   React interface
test/           node:test suites and the OpenAI/System One fixture server
```

Pushing a `v*` tag builds macOS, Windows and Linux installers and attaches them to the GitHub release for that version. If the release already exists (for example, created in the GitHub UI), the files are added to it.

## Relationship to vLLM Semantic Router

Following the discussion in [vllm-project/semantic-router#7304](https://github.com/vllm-project/semantic-router/issues/7304), Jev Duo stays a standalone project that depends only on public APIs. The integration notes proposed for the semantic-router docs are in [docs/semantic-router-integration.md](docs/semantic-router-integration.md).

## License

[MIT](LICENSE)
