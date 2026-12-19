// In-browser stand-in for the Electron bridge, used by `npm run preview:web`
// to work on the interface without any backend. Nothing here is shipped as data.
import type { ChatEvent, Conversation, Settings, Turn } from './api';

const now = Date.now();
const hour = 3600_000;

let settings: Settings = {
  language: 'en',
  theme: 'system',
  backend: 'vllm',
  stream: true,
  showRouting: true,
  sendOnEnter: true,
  autoUpdate: true,
  providers: {
    vllm: { baseUrl: 'https://app.vllm-sr.ai/v1', apiKey: '••••••••' },
    typesafe: { baseUrl: 'https://api.typesafe.ai/v1', apiKey: '' },
    local: { baseUrl: 'http://127.0.0.1:8009/v1', model: 'kev-latest', protocol: 'systemone', apiKey: '' },
  },
  models: [
    {
      id: 'writer', baseUrl: 'http://127.0.0.1:8000/v1', model: 'qwen3-8b',
      description: 'Writing, reasoning and general questions', inputs: ['text'],
      textBudgetBytes: 16000, apiKey: '', enabled: true, tools: true,
    },
    {
      id: 'vision', baseUrl: 'http://127.0.0.1:8001/v1', model: 'qwen2.5-vl-7b',
      description: 'Analyze current images or video', inputs: ['text', 'image', 'video'],
      textBudgetBytes: 24000, apiKey: '', enabled: true,
    },
  ],
  toolsEnabled: true,
  autoApproveTools: false,
  webTools: { enabled: true, provider: 'auto', apiKey: '', baseUrl: '', confirm: false },
  localTools: { enabled: true, folder: '', commands: true, confirmWrites: true },
  mcpServers: [
    { id: 'filesystem', name: 'Filesystem', transport: 'stdio', command: 'npx', args: ['-y', '@modelcontextprotocol/server-filesystem', '~/Documents'], env: {}, enabled: true, confirm: true },
    { id: 'docs', name: 'Docs search', transport: 'http', url: 'https://mcp.example.com/mcp', headers: { Authorization: '••••••••' }, enabled: true, confirm: false },
  ],
  assistants: [
    { id: 'default', name: 'General assistant', icon: '✦', prompt: '' },
    { id: 'translator', name: 'Translator', icon: '文', prompt: 'Translate between English and Chinese.' },
    { id: 'reviewer', name: 'Code reviewer', icon: '⌘', prompt: 'Review code for bugs and clarity.' },
  ],
};

const conversations: Conversation[] = [
  { session: 'c1', title: 'Quarterly sales chart summary', pinned: true, settings: { backend: 'vllm' }, created: now - 2 * hour, updated: now - 2 * hour },
  { session: 'c2', title: 'Compare routing strategies', pinned: false, settings: { backend: 'vllm' }, created: now - 5 * hour, updated: now - 5 * hour },
  { session: 'c3', title: 'Translate release notes', pinned: false, settings: { backend: 'typesafe' }, created: now - 30 * hour, updated: now - 30 * hour },
  { session: 'c4', title: 'Local pool smoke test', pinned: false, settings: { backend: 'local' }, created: now - 6 * 24 * hour, updated: now - 6 * 24 * hour },
];

const histories: Record<string, Turn[]> = {
  c1: [
    {
      seq: 1, prompt: 'Which month had the highest sales in this chart?', backend: 'vllm', model: 'qwen2.5-vl-72b',
      attachments: [],
      reply: '**March** had the highest sales, at about **$48k**, roughly 22% above February.\n\n| Month | Sales |\n| --- | --- |\n| January | $35k |\n| February | $39k |\n| March | $48k |',
      routing: { decision: 'vision_analysis', trace: 'signals=modality:image,domain:business → decision=vision_analysis → model=qwen2.5-vl-72b' },
    },
    {
      seq: 2, prompt: 'Turn that into one sentence for the weekly report.', backend: 'vllm', model: 'qwen3-32b',
      attachments: [],
      reply: 'Sales peaked in March at roughly $48k, up 22% month over month, driven by the spring campaign.\n\n```python\ngrowth = (48 - 39) / 39\nprint(f"{growth:.0%}")  # 23%\n```',
      routing: { decision: 'general_writing', trace: 'signals=domain:business,complexity:low → decision=general_writing → model=qwen3-32b' },
    },
  ],
};

histories.c2 = [
  {
    seq: 1, prompt: 'What does our routing doc say about multimodal history?', backend: 'local', model: 'qwen3-8b',
    attachments: [],
    tools: [
      { id: 't1', name: 'filesystem__search_files', tool: 'search_files', server: 'Filesystem', arguments: { path: '~/Documents', pattern: 'routing' }, status: 'done', result: '~/Documents/semantic-router-integration.md' },
      { id: 't2', name: 'filesystem__read_text_file', tool: 'read_text_file', server: 'Filesystem', arguments: { path: '~/Documents/semantic-router-integration.md' }, status: 'done', result: '## Multimodal history\nMedia is only sent on the turn where it was attached…' },
    ],
    reply: 'Your doc says media is **only sent on the turn where it was attached**. Later turns carry plain-text history with a short `[Earlier attachments: image]` note, so the router sees each turn\'s real modality.',
  },
];

const listeners = new Set<(event: ChatEvent) => void>();
let approve = () => {};
const ok = <T,>(value: T) => Promise.resolve({ ok: true as const, value });

export const mockBridge = {
  platform: 'web',
  pathForFile: () => '',
  onChatEvent(listener: (event: ChatEvent) => void) {
    listeners.add(listener);
    return () => listeners.delete(listener);
  },
  async call(channel: string, ...args: any[]) {
    switch (channel) {
      case 'settings:get': return ok(settings);
      case 'settings:save': settings = args[0]; return ok(settings);
      case 'conversations:list': {
        const q = (args[0] ?? '').toLowerCase();
        return ok(conversations.filter((c) => c.title.toLowerCase().includes(q))
          .sort((a, b) => Number(b.pinned) - Number(a.pinned) || b.updated - a.updated));
      }
      case 'conversations:save': {
        let c = conversations.find((x) => x.session === args[0]);
        if (!c) { c = { session: args[0], title: '', pinned: false, settings: {}, created: Date.now(), updated: Date.now() }; conversations.push(c); }
        Object.assign(c, Object.fromEntries(Object.entries(args[1]).filter(([, v]) => v !== undefined)));
        return ok(c);
      }
      case 'conversations:remove': conversations.splice(conversations.findIndex((c) => c.session === args[0]), 1); return ok(undefined);
      case 'conversations:history': return ok(histories[args[0]] ?? []);
      case 'chat:send': {
        const req = args[0];
        const reply = 'This is a preview reply. In the desktop app, your request goes to the **' + req.backend + '** backend and streams back here.';
        const model = req.backend === 'vllm' ? 'qwen3-32b' : 'writer';
        listeners.forEach((l) => l({ requestId: req.requestId, type: 'route', route: 'auto', model }));
        if (settings.toolsEnabled && settings.mcpServers.length) {
          const call = { id: 'm1', name: 'filesystem__list_directory', tool: 'list_directory', server: 'Filesystem', arguments: { path: '~/Documents' }, result: '', status: 'approval' as const };
          if (!settings.autoApproveTools) {
            listeners.forEach((l) => l({ requestId: req.requestId, type: 'tool', call }));
            await new Promise<void>((r) => { approve = r; });
          }
          listeners.forEach((l) => l({ requestId: req.requestId, type: 'tool', call: { ...call, status: 'done', result: '[FILE] notes.md\n[DIR] projects' } }));
        }
        for (const word of reply.split(/(?<= )/)) {
          await new Promise((r) => setTimeout(r, 40));
          listeners.forEach((l) => l({ requestId: req.requestId, type: 'delta', text: word }));
        }
        const turns = (histories[req.session] ??= []);
        if (req.replaceLast) turns.pop();
        const turn: Turn = { seq: turns.length + 1, prompt: req.prompt, reply, backend: req.backend, model, attachments: [],
          routing: { decision: 'general_chat', trace: 'signals=domain:general → decision=general_chat → model=' + model } };
        turns.push(turn);
        const c = conversations.find((x) => x.session === req.session);
        if (c) { c.updated = Date.now(); if (!c.title) c.title = req.prompt.slice(0, 60); }
        else conversations.push({ session: req.session, title: req.prompt.slice(0, 60), pinned: false, settings: {}, created: Date.now(), updated: Date.now() });
        return ok({ route: 'auto', model, reply, seq: turn.seq, backend: req.backend, routing: turn.routing });
      }
      case 'chat:approve':
        if (args[2] && args[3]) settings = { ...settings, autoApproveTools: true };
        approve();
        return ok(args[2] && args[3] ? settings : undefined);
      case 'decide:run': return ok({ q1: { type: 'choice', choice: 'returns', confidence: 0.92 } });
      case 'backend:probe': return ok({ ok: true, status: 200, ms: 182 });
      case 'update:get': case 'update:check':
        return ok(new URLSearchParams(location.search).has('update-ready')
          ? { status: 'ready', version: '1.0.5', next: '1.0.6', canInstall: true, supported: true }
          : { status: 'latest', version: '1.0.5', canInstall: true, supported: true });
      case 'app:info': return ok({ version: '1.0.0', platform: 'web', dataDir: '~/.jev-duo' });
      default: return ok(undefined);
    }
  },
};
