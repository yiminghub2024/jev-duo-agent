# Contributing

Thanks for helping improve Jev Duo. Issues and pull requests are welcome in English or Chinese.

## Setup

```sh
npm ci
npm run dev
```

`npm run preview:web` opens the interface in a browser with sample data. It needs no backend and no keys.

## Before you open a pull request

```sh
npm run typecheck
npm test
```

- Keep the core (`src/`) free of Electron imports. The CLI, the OpenClaw plugin and the desktop app share it.
- Add new interface text in English in the component and its Simplified Chinese translation to `src/ui.zh-CN.json`.
- The app only uses public APIs (Chat Completions and System One). Please keep it that way.
- Never log or send API keys anywhere except the endpoint they belong to.

## Releases

Bump `version` in `package.json`, then push a tag such as `v1.1.0`. The release workflow builds installers for macOS, Windows and Linux and attaches them to the GitHub release for that version.
