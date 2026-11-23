# Jev Duo Agent

The Windows and macOS desktop clients start in English. Choose **简体中文** or **English** at the bottom of the sidebar to switch languages. The choice is saved for the next launch.

**macOS 图形客户端**支持 macOS 15 及以上版本，提供 Apple 芯片与 Intel 两个发行包。解压后打开 `Jev Duo.app`，在“连接设置”中管理模型、Endpoint 和 Key。[macOS 下载与使用说明](macos/README.md)

**Windows 11 x64 客户端**可以在图形界面内选择服务、配置各模型的 Endpoint 和 API Key、管理会话和发送附件。下载 ZIP 后完整解压，双击 `JevDuo.exe` 即可启动。[下载客户端](https://github.com/yiminghub2024/jev-duo-agent/releases/latest/download/JevDuo-Windows-x64.zip) · [Windows 使用说明](desktop/WINDOWS.md)

给 OpenClaw 增加 `openclaw jev`，也可以作为独立 CLI 运行。同一段对话可以从读图、读视频切到纯文本模型。后续模型能看到此前的提问和识别结论，原始媒体只随用户本轮显式提供的附件发送。

## 三种后端

| `--backend` | 决策 | 回答问题 |
| --- | --- | --- |
| `vllm`（默认） | `decide` 调用 System Duo 的 `vllm-sr/d3-flash` | `ask` 调用 `vllm-sr/auto`，由服务端选择实际生成模型。支持文字和内联图片。视频可用于 `decide` 的结构化问题。 |
| `typesafe` | TypeSafe 云端 `jev-latest` 对候选模型做 Choice 决策，也可直接回答 Choice、Score、Noul 等类型化问题 | 在你配置的 OpenAI 兼容模型上生成回复。只做结构化决策时只需 TypeSafe 密钥。 |
| `local` | 本地 System One 接口，或能返回候选模型标识的 Chat Completions 接口 | 路由到自定义模型池。每个模型独立配置地址、模型名、输入模态、文本预算和可选的密钥环境变量。 |

## 安装

使用 Node.js 22.16 或以上版本。OpenClaw 插件入口使用宿主提供的 CLI 注册接口，独立运行时只依赖 Commander。

```sh
git clone https://github.com/yiminghub2024/jev-duo-agent.git
cd jev-duo-agent
npm ci
node cli.js --help
npm test
```

已安装 OpenClaw 的用户可在仓库目录下注册插件。后续示例中的 `node cli.js` 均可替换为 `openclaw jev`。

```sh
openclaw plugins install --link .
openclaw plugins enable jev-duo-agent
openclaw jev --help
```

## 第一次对话

配置环境变量 `VLLM_SR_API_KEY` 后，在同一会话先看图，再做文本追问。把文件名换成自己的图片。

```sh
node cli.js ask "读出图表中销量最高的月份" --session report --file sales.png
node cli.js ask "把刚才的结论改写成周报的一句话" --session report
node cli.js history --session report
```

TypeSafe 可以直接运行仓库自带的结构化决策示例。设置 `TYPESAFE_API_KEY` 后执行：

```sh
node cli.js decide examples/decision.json --backend typesafe
```

决策文件包含 `state` 和 `questions`。可以传 `--file` 加入本轮材料。TypeSafe 的图像决策支持符合其尺寸限制的 PNG/JPEG，System Duo 的决策接口可接收图片或视频。加上 `--session report` 会保存结构化结果，之后用 `ask --session report` 可以引用该结果。独立调用 `decide` 时以文件中的 state 为准。

## 本地模型池与混合部署

复制 `examples/models.json` 为 `config.local.json`，把示例端口和模型名替换成已经部署的服务。URL 指向 API 根路径（通常以 `/v1` 结尾）。`writer` 和 `vision` 是本地别名，`model` 是该服务实际接受的模型 ID。为需要凭证的端点增加 `"keyEnv": "MY_MODEL_KEY"`，再设置该环境变量。

```sh
node cli.js ask "总结会议视频" --backend local --config config.local.json --session meeting --file meeting.mp4
node cli.js ask "列出刚才的三个要点" --backend local --config config.local.json --session meeting --model writer
node cli.js ask "把三个要点写成邮件" --backend typesafe --config config.local.json --session meeting
```

本地决策模型使用 `localDecision.protocol = "systemone"`，请求发往 `/systemone`。若部署的是 OpenAI 兼容的生成式路由器，设为 `"chat"` 并更换对应地址及模型名。生成模型统一调用 `/chat/completions`。示例中的 `video` 要求该端点支持内联 `video_url` 扩展，请按实际部署填写 `inputs`。可用 `JEV_CONFIG`、`JEV_BACKEND` 设置 CLI 默认值。

## 一轮请求如何构建

1. 按本轮附件与文本大小过滤候选模型。手选的模型也经过同一检查。没有候选时在发请求前报错。
2. 有多个候选时，由决策服务从允许的别名中选择。它只接收本轮问题文本、附件类型和最近两轮的文字摘录。单一候选或显式指定模型时直接执行。托管 System Duo 的生成路由由服务内部完成。
3. 根据选中模型的 `textBudgetBytes` 从新到旧加入完整问答对。历史消息的 `content` 都是字符串；附件只留下类型说明和上一轮的回答。纯文本轮连当前消息也是字符串。要求重新查看细节时，重新附上原文件。
4. 收到有效回答后，在一个 SQLite 事务中写入提问、回复、后端、模型以及媒体引用。媒体字节按 SHA-256 去重。请求失败时不会留下半轮记录。同时写同一会话时，基于旧历史生成的迟到结果会报告冲突，用户可按新历史重新提问。

`--session` 是本地数据库里的对话标识。默认数据库在 `~/.jev-duo/history.sqlite`，可用 `JEV_DATA_DIR` 指定位置。这个入口独立于 OpenClaw 主会话，数据库保留所有已提交的轮次。每次最多读取最近 64 轮，再按模型文本预算裁剪。字节预算便于跨模型配置，实际部署时请为输出和视觉 token 预留上下文空间。归档包含原始附件与对话明文，请选择当前用户专用的数据目录。

## 上游与接口资料

项目采用 OpenClaw 的原生 CLI 插件接口，仅扩展 `openclaw jev` 下的命令。选型时（2026-11-23）OpenClaw 在 GitHub 有 395,062 Stars，采用 MIT 许可证。本仓库独立实现会话归档和请求适配。

- [OpenClaw](https://github.com/openclaw/openclaw) · [CLI 插件接口](https://docs.openclaw.ai/plugins/sdk-overview/cli-and-discovery)
- [System Duo API](https://app.vllm-sr.ai/docs)
- [TypeSafe Jev](https://docs.typesafe.ai/introduction) · [图像输入限制](https://docs.typesafe.ai/images)
