export type Backend = 'vllm' | 'typesafe' | 'local';
export type Kind = 'text' | 'image' | 'video';

export interface ModelEntry {
  id: string;
  previousId?: string;
  baseUrl: string;
  model: string;
  description: string;
  inputs: Kind[];
  textBudgetBytes: number;
  /** The model supports OpenAI function calling, so it can use MCP tools. */
  tools?: boolean;
  apiKey: string;
  enabled?: boolean;
}

export type SearchProvider = 'auto' | 'bing' | 'duckduckgo' | 'tavily' | 'brave' | 'searxng';

/** Built-in web_search and fetch_page. */
export interface WebToolSettings {
  enabled: boolean;
  provider: SearchProvider;
  apiKey: string;
  baseUrl: string;
  confirm: boolean;
}

/** Built-in file tools and run_command, limited to one working folder. */
export interface LocalToolSettings {
  enabled: boolean;
  /** Empty: the home folder. */
  folder: string;
  commands: boolean;
  confirmWrites: boolean;
}

/** An MCP server whose tools the model may call. Env and header values are secrets. */
export interface McpServer {
  id: string;
  previousId?: string;
  name: string;
  transport: 'stdio' | 'http';
  command?: string;
  args?: string[];
  env?: Record<string, string>;
  url?: string;
  headers?: Record<string, string>;
  enabled?: boolean;
  /** Ask before each call. On unless turned off. */
  confirm?: boolean;
}

export interface ToolCall {
  id: string;
  name: string;
  tool: string;
  server: string;
  arguments: unknown;
  status: 'approval' | 'running' | 'done' | 'error' | 'denied';
  result: string;
}

export interface Assistant {
  id: string;
  name: string;
  icon: string;
  prompt: string;
}

export interface Settings {
  language: 'en' | 'zh-CN';
  theme: 'system' | 'light' | 'dark';
  backend: Backend;
  stream: boolean;
  showRouting: boolean;
  sendOnEnter: boolean;
  autoUpdate: boolean;
  providers: {
    vllm: { baseUrl: string; apiKey: string };
    typesafe: { baseUrl: string; apiKey: string };
    local: { baseUrl: string; model: string; protocol: 'systemone' | 'chat'; apiKey: string };
  };
  models: ModelEntry[];
  toolsEnabled: boolean;
  autoApproveTools: boolean;
  webTools: WebToolSettings;
  localTools: LocalToolSettings;
  mcpServers: McpServer[];
  assistants: Assistant[];
}

export interface ConversationSettings {
  backend?: Backend;
  model?: string;
  assistantId?: string;
}

export interface Conversation {
  session: string;
  title: string;
  pinned: boolean;
  settings: ConversationSettings;
  created: number;
  updated: number;
}

export interface AttachmentRef {
  digest: string;
  mime: string;
  kind: Kind;
}

export interface Turn {
  seq: number;
  prompt: string;
  reply: string;
  backend: string;
  model: string;
  attachments: AttachmentRef[];
  routing?: { decision: string | null; trace: string | null };
  tools?: ToolCall[];
}

/** A file waiting in the composer. */
export interface PendingFile {
  key: string;
  name: string;
  mime: string;
  kind: Kind;
  size: number;
  path?: string;
  data?: Uint8Array;
  digest?: string;
  preview?: string;
}

export interface SendResult {
  route: string;
  model: string;
  reply: string;
  seq: number;
  backend: Backend;
  routing?: { decision: string | null; trace: string | null };
}

export type ChatEvent =
  | { requestId: string; type: 'route'; route: string; model: string }
  | { requestId: string; type: 'delta'; text: string }
  | { requestId: string; type: 'tool'; call: ToolCall }
  | { requestId: string; type: 'notice'; text: string };

type Reply<T> = { ok: true; value: T } | { ok: false; error: string };

export interface UpdateState {
  status: 'idle' | 'dev' | 'checking' | 'latest' | 'available' | 'downloading' | 'ready' | 'error';
  version: string;
  next?: string;
  percent?: number;
  error?: string;
  canInstall?: boolean;
  supported?: boolean;
}

interface Bridge {
  call(channel: string, ...args: unknown[]): Promise<Reply<unknown>>;
  onChatEvent(listener: (event: ChatEvent) => void): () => void;
  onUpdate?(listener: (state: UpdateState) => void): () => void;
  pathForFile(file: File): string;
  platform: string;
}

declare global {
  interface Window {
    jev?: Bridge;
  }
}

export const bridge: Bridge = window.jev ?? (await import('./mock')).mockBridge;
export const platform = bridge.platform;

async function call<T>(channel: string, ...args: unknown[]): Promise<T> {
  const reply = await bridge.call(channel, ...args);
  if (!reply.ok) throw new Error(reply.error);
  return reply.value as T;
}

export const api = {
  settings: () => call<Settings>('settings:get'),
  saveSettings: (next: Settings) => call<Settings>('settings:save', next),
  conversations: (query?: string) => call<Conversation[]>('conversations:list', query),
  saveConversation: (session: string, meta: Partial<Pick<Conversation, 'title' | 'pinned' | 'settings'>>) =>
    call<Conversation>('conversations:save', session, meta),
  removeConversation: (session: string) => call<void>('conversations:remove', session),
  history: (session: string) => call<Turn[]>('conversations:history', session),
  exportConversation: (session: string, title: string) => call<boolean>('conversations:export', session, title),
  attachment: (digest: string, mime: string) => call<string | undefined>('attachments:get', digest, mime),
  describeFiles: (paths: string[]) =>
    call<{ path: string; name: string; mime: string; kind: Kind; size: number }[]>('attachments:describe', paths),
  pickFiles: () =>
    call<{ path: string; name: string; mime: string; kind: Kind; size: number }[]>('attachments:pick'),
  send: (request: {
    requestId: string;
    session: string;
    prompt: string;
    attachments: Partial<PendingFile>[];
    backend: Backend;
    model?: string;
    assistantId?: string;
    replaceLast?: boolean;
  }) => call<SendResult>('chat:send', request),
  abort: (requestId: string) => call<void>('chat:abort', requestId),
  approve: (requestId: string, callId: string, allow: boolean, always = false) =>
    call<Settings | undefined>('chat:approve', requestId, callId, allow, always),
  pickFolder: (current?: string) => call<string | undefined>('dialog:folder', current),
  testMcp: (id: string) => call<{ name: string; description: string }[]>('mcp:test', id),
  decide: (request: {
    backend: Backend;
    state: string;
    questions: Record<string, unknown>;
    attachments: Partial<PendingFile>[];
  }) => call<Record<string, Record<string, unknown>>>('decide:run', request),
  probe: (backend: Backend) => call<{ ok: boolean; status: number; ms: number }>('backend:probe', backend),
  info: () => call<{ version: string; platform: string; dataDir: string; home?: string }>('app:info'),
  open: (url: string) => call<void>('app:open', url),
  update: () => call<UpdateState>('update:get'),
  checkUpdate: () => call<UpdateState>('update:check'),
  installUpdate: () => call<void>('update:install'),
  onUpdate: (listener: (state: UpdateState) => void) => bridge.onUpdate?.(listener) ?? (() => {}),
  onChatEvent: (listener: (event: ChatEvent) => void) => bridge.onChatEvent(listener),
};

export const newId = () =>
  Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 8);
