<div align="center">

<img src="build/icon.png" width="88" alt="Jev Duo" />

# Jev Duo

**面向 System Duo（vLLM Semantic Router）、TypeSafe Jev 和自托管模型池的开源桌面 Agent 客户端。**

同一段对话可以在读图、读视频和纯文本模型之间切换。<br/>
后续提问能看到之前的问答，图片和视频不会被重复发送。

[English](README.md) · 简体中文

<img src="docs/images/chat-dark-zh.png" width="860" alt="Jev Duo 深色主题" />

</div>

## 功能

- **三种后端，一个窗口。** 每个会话都可以在托管或自部署的 **System Duo**、**TypeSafe Jev** 与 OpenAI 兼容的**本地模型池**之间切换。
- **路由可见。** 每条回答都标明实际生成的模型。使用 System Duo 时，可一键查看语义路由 `x-vsr-*` 响应头里的决策和追踪信息。
- **按能力选模型。** 每个模型声明可读取的输入类型（文本、图片、视频）和文本预算。本轮只会发给能读取附件的模型，再由路由或 Jev 从中选择。
- **轻量的多模态历史。** 之后的请求里，之前的图片和视频只保留一句说明，纯文本模型也能回答关于图表的追问。
- **常用的对话功能都有。** 流式输出与停止、重新生成、编辑后重发、表格与代码高亮的 Markdown、拖放或粘贴附件、会话搜索、置顶、重命名、导出 Markdown、快捷键。
- **内置联网搜索。** 无需配置即可搜索网页、读取网页正文（默认用必应或 DuckDuckGo，无需 Key；也支持 Tavily、Brave、SearXNG），问“北京天气”直接就能查。
- **内置文件与命令工具。** 提供主流开源 Agent 通用的 `read_file`、`write_file`、`edit_file`、`list_directory`、`find_files`、`search_files` 和 `run_command`，只能访问你指定的工作目录；读取直接执行，写文件和执行命令先征得同意。
- **MCP 工具调用。** 接入任意 [Model Context Protocol](https://modelcontextprotocol.io) 服务（本地 stdio 或远程 Streamable HTTP），模型就能调用它的工具：搜索、读写文件、数据库、你自己的 API。每次调用都会显示参数和结果，默认先征得你同意再执行。在“设置 > 工具（MCP）”里添加，或直接粘贴 README 里常见的 `mcpServers` JSON。
- **助手。** 为会话选择带系统提示词的助手。
- **类型化决策。** 向 System One 提出单选或是非问题，获得结构化答案。
- **本地优先。** 会话保存在本地 SQLite（`~/.jev-duo`）。API Key 使用系统钥匙串加密，不会进入界面进程。
- **简体中文与英文**界面，浅色与深色主题。

## 下载

在 [Releases](https://github.com/yiminghub2024/jev-duo-agent/releases) 下载对应系统的安装包：macOS 12 及以上（Apple 芯片或 Intel）的 `.dmg`，Windows 10/11（x64 或 Arm）的 `.exe`，Linux 的 `.AppImage` 或 `.deb`。未签名的构建首次打开会有提示，在 macOS 上右键应用并选择“打开”即可。

**在线更新。** 应用启动时和之后每 6 小时会检查 GitHub Releases，也可以在“设置 → 关于”里手动检查。Windows 和 Linux（AppImage 或 deb）会在后台下载新版本，重启即可完成更新。macOS 只能给已签名的应用自动安装更新，所以未签名的 macOS 版本会提示有新版本，并给出下载链接。

## 版本记录

| 版本 | 日期 | 主要内容 |
| --- | --- | --- |
| [1.0.8](https://github.com/yiminghub2024/jev-duo-agent/releases/tag/v1.0.8) | 2026-12-19 | 补发 1.0.7 文件工具的 Windows 版（路径统一用正斜杠显示）。 |
| [1.0.7](https://github.com/yiminghub2024/jev-duo-agent/releases/tag/v1.0.7) | 2026-12-19 | **内置文件与命令工具**：在你选定的工作目录里读、写、改、列出、查找和搜索文件，并可执行命令。 |
| [1.0.6](https://github.com/yiminghub2024/jev-duo-agent/releases/tag/v1.0.6) | 2026-12-18 | **每小时自动更新**：新版本在后台下载好后弹出提示，点一下即重启到最新版；可在“设置 > 关于”中关闭。 |
| [1.0.5](https://github.com/yiminghub2024/jev-duo-agent/releases/tag/v1.0.5) | 2026-12-18 | **内置联网搜索与网页读取**，无需配置；没有接入工具时输入框旁会提示“未接工具”。 |
| [1.0.4](https://github.com/yiminghub2024/jev-duo-agent/releases/tag/v1.0.4) | 2026-12-18 | 工具调用支持**始终允许**：在审批卡片上点一次，或在设置里打开开关，之后的工具调用都不再询问。 |
| [1.0.3](https://github.com/yiminghub2024/jev-duo-agent/releases/tag/v1.0.3) | 2026-12-18 | **MCP 工具调用**：接入本地或远程 MCP 服务，模型可调用其工具，每次调用可审批；路由优先选择支持 function calling 的模型。 |
| [1.0.2](https://github.com/yiminghub2024/jev-duo-agent/releases/tag/v1.0.2) | 2026-12-17 | **应用内自动更新**；把 TypeSafe Jev 加进模型池时给出明确提示（它只负责路由，不生成回复）。 |
| [1.0.1](https://github.com/yiminghub2024/jev-duo-agent/releases/tag/v1.0.1) | 2026-12-17 | 说明 TypeSafe Jev 是在你的对话模型中做选择的 System One 路由；修复它的连接测试。 |
| [1.0.0](https://github.com/yiminghub2024/jev-duo-agent/releases/tag/v1.0.0) | 2026-12-17 | 首个跨平台版本：macOS、Windows、Linux 统一桌面客户端，三种后端、路由可见、多模态历史隔离、本地会话存档。 |

## 快速开始

1. 打开 **设置 → 后端服务**。
2. 填入 [app.vllm-sr.ai](https://app.vllm-sr.ai/docs) 的 System Duo API Key，或把接口地址改为你自己部署的 [semantic-router](https://github.com/vllm-project/semantic-router)。
3. 开始对话。随时可以在顶部切换后端或模型。

使用 **TypeSafe** 或 **本地模型池** 时，在 **设置 → 模型池** 中添加模型：别名、接口地址（通常以 `/v1` 结尾）、模型 ID、供路由参考的简短描述、可读取的输入类型和文本预算。本地路由是可选的，不配置时请手动选择模型，或只保留一个可用模型。

## 三种后端

| 后端 | 由谁选择模型 | 由谁回答 |
| --- | --- | --- |
| **System Duo** | `vllm-sr/auto` 背后的语义路由 | 路由选中的模型。客户端发送 `X-Vsr-Debug: true`，并显示 `x-vsr-selected-model`、`x-vsr-selected-decision` 和 `x-vsr-trace`。 |
| **TypeSafe Jev** | `jev-latest` 在可用模型中做 Choice 决策 | 你的 OpenAI 兼容模型 |
| **本地模型池** | 你的 System One 接口（`/systemone`），或能返回模型别名的对话模型 | 你的 OpenAI 兼容模型 |

所有请求都只使用公开接口：Chat Completions（SSE 流式）和 System One。

## 命令行与 OpenClaw

同一套核心也提供命令行和 [OpenClaw](https://github.com/openclaw/openclaw) 插件，与桌面端共用会话存档。

```sh
npm ci
export VLLM_SR_API_KEY=...
node cli.js ask "读出图表中销量最高的月份" --session report --file sales.png
node cli.js ask "把刚才的结论改写成周报的一句话" --session report
node cli.js decide examples/decision.json --backend typesafe
openclaw plugins install --link . && openclaw plugins enable jev-duo-agent
```

## 开发

需要 Node.js 22.16 或以上版本。`npm run dev` 启动带热更新的桌面端，`npm run preview:web` 在浏览器中用示例数据预览界面，`npm test` 运行测试，`npm run dist` 生成当前系统的安装包。推送 `v*` 标签会自动构建三个平台的安装包并上传到对应版本的 Release。

## 许可证

[MIT](LICENSE)
