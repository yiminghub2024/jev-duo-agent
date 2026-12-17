<!--
Draft for the vLLM Semantic Router docs, as agreed in
https://github.com/vllm-project/semantic-router/issues/7304.
The client stays in its own repository; this page only describes how it uses
public APIs. Adjust the front matter to the docs site's conventions.
-->

# Desktop client: Jev Duo

[Jev Duo](https://github.com/yiminghub2024/jev-duo-agent) is a community-maintained, MIT-licensed desktop client for Windows, macOS and Linux. It talks to Semantic Router through the public OpenAI-compatible API, so it works with the hosted System Duo service and with your own deployment. The project is maintained outside this repository and is not part of Semantic Router releases.

## Connect to an endpoint

1. Install the client from the project's [Releases](https://github.com/yiminghub2024/jev-duo-agent/releases).
2. Open **Settings → Backends → System Duo**.
3. Set **Base URL** to the router's OpenAI-compatible root, for example `https://app.vllm-sr.ai/v1` or `http://localhost:8801/v1` for a local deployment.
4. Paste an API key if your endpoint requires one. Keys are encrypted with the operating system's credential store.
5. Use **Test connection** to call `GET /models`.

The client sends each chat turn to `POST /chat/completions` with `"model": "vllm-sr/auto"` and lets the router choose the serving model. Streaming uses standard SSE `data:` events and ends at `[DONE]`.

## Routing headers

When **Show routing details** is on, the client adds `X-Vsr-Debug: true` to each request and reads these response headers:

| Header | Shown as |
| --- | --- |
| `x-vsr-selected-model` | The model badge under each answer |
| `x-vsr-selected-decision` | **Decision** in the routing panel |
| `x-vsr-trace` | **Trace** in the routing panel |

Headers are stored with the turn, so the routing panel still works after a restart. If a deployment does not return a header, the panel says so instead of guessing.

## Model capabilities and switching

The client can also run beside Semantic Router with other backends in the same chat:

- **System Duo**: the router picks the model (`vllm-sr/auto`).
- **TypeSafe Jev** and **Local pool**: the user lists OpenAI-compatible models with the inputs each one reads (`text`, `image`, `video`) and a text budget in bytes. A System One endpoint (`POST /systemone`, `choice` question) or a chat model picks among the models that can read the current turn.

Switching backends keeps the conversation: the next request carries the earlier text turns, trimmed to the new model's budget.

## Multimodal history

Images are sent inline as `image_url` data URLs and videos as `video_url` data URLs, only on the turn where the user attached them. In later turns, history messages are plain strings, and an earlier attachment is replaced by a note such as `[Earlier attachments: image]`. This keeps follow-up requests small and lets a text-only model answer a follow-up about an image. To look at the image again, the user attaches it again.

Typed decisions use `POST /systemone` with `images` and `videos` arrays of data URLs.

## Language

The interface is available in English (default) and Simplified Chinese. The choice is saved in the client's settings.

## Where to report issues

Client issues belong in the [Jev Duo issue tracker](https://github.com/yiminghub2024/jev-duo-agent/issues). Routing behaviour issues belong in this repository.
