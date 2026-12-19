import { useEffect, useState } from 'react';
import {
  Bot, CheckCircle2, ClipboardPaste, FolderOpen, Globe, Cloud, Cpu, ExternalLink, Info, Loader2, Plug, Plus, Server, SlidersHorizontal, Sparkles, Trash2, Wrench, X, XCircle,
} from 'lucide-react';
import { api, newId, type Assistant, type Backend, type Kind, type McpServer, type ModelEntry, type SearchProvider, type Settings, type UpdateState } from '../api';
import { updateText } from './UpdateNotice';
import { useT } from '../i18n';

type Tab = 'general' | 'backends' | 'models' | 'tools' | 'assistants' | 'about';

function Field(props: { label: string; hint?: string; children: React.ReactNode }) {
  return (
    <label className="field">
      <span className="field-label">{props.label}</span>
      {props.children}
      {props.hint && <span className="field-hint">{props.hint}</span>}
    </label>
  );
}

function Segmented<V extends string>(props: { value: V; options: { value: V; label: string }[]; onChange(v: V): void }) {
  return (
    <div className="segmented">
      {props.options.map((o) => (
        <button key={o.value} className={o.value === props.value ? 'on' : ''} onClick={() => props.onChange(o.value)}>
          {o.label}
        </button>
      ))}
    </div>
  );
}

function Toggle(props: { checked: boolean; onChange(v: boolean): void; label: string; hint?: string }) {
  return (
    <div className="toggle-row" onClick={() => props.onChange(!props.checked)}>
      <div>
        <div className="field-label">{props.label}</div>
        {props.hint && <div className="field-hint">{props.hint}</div>}
      </div>
      <button className={'switch' + (props.checked ? ' on' : '')} role="switch" aria-checked={props.checked}>
        <span />
      </button>
    </div>
  );
}

function KeyInput(props: { value: string; onChange(v: string): void; placeholder?: string }) {
  const t = useT();
  return (
    <input
      type="password"
      value={props.value}
      placeholder={props.placeholder ?? t('Not set')}
      autoComplete="off"
      onFocus={(e) => props.value === '••••••••' && e.target.select()}
      onChange={(e) => props.onChange(e.target.value)}
    />
  );
}

function Probe({ backend, dirty }: { backend: Backend; dirty: boolean }) {
  const t = useT();
  const [state, setState] = useState<{ busy?: boolean; ok?: boolean; text?: string }>({});
  useEffect(() => setState({}), [dirty]);
  return (
    <div className="probe">
      <button
        className="button ghost small"
        disabled={state.busy || dirty}
        title={dirty ? t('Save changes first') : undefined}
        onClick={async () => {
          setState({ busy: true });
          try {
            const r = await api.probe(backend);
            setState({ ok: r.ok, text: r.ok ? t('Connected in {ms} ms', { ms: r.ms }) : 'HTTP ' + r.status });
          } catch (err) {
            setState({ ok: false, text: (err as Error).message });
          }
        }}
      >
        {state.busy ? <Loader2 size={14} className="spin" /> : null}
        {t('Test connection')}
      </button>
      {state.text && (
        <span className={'probe-result ' + (state.ok ? 'ok' : 'bad')}>
          {state.ok ? <CheckCircle2 size={14} /> : <XCircle size={14} />} {state.text}
        </span>
      )}
    </div>
  );
}

function ModelEditor({ model, onChange, onRemove }: { model: ModelEntry; onChange(m: ModelEntry): void; onRemove(): void }) {
  const t = useT();
  const toggle = (kind: Kind) =>
    onChange({ ...model, inputs: model.inputs.includes(kind) ? model.inputs.filter((k) => k !== kind) : [...model.inputs, kind] });
  return (
    <div className="card model-card">
      <div className="card-head">
        <Cpu size={16} />
        <input className="inline-title" value={model.id} placeholder={t('alias')} onChange={(e) => onChange({ ...model, id: e.target.value.replace(/\s/g, '-') })} />
        <label className="mini-toggle">
          <input type="checkbox" checked={model.enabled !== false} onChange={(e) => onChange({ ...model, enabled: e.target.checked })} />
          {t('Enabled')}
        </label>
        <button className="icon-button small" title={t('Remove')} onClick={onRemove}><Trash2 size={14} /></button>
      </div>
      {(/typesafe\.ai/i.test(model.baseUrl) || /^jev-/i.test(model.model)) && (
        <p className="form-warning">{t('TypeSafe Jev only answers typed questions on /systemone and cannot write replies, so it cannot be a pool model. Set its key under Backends instead, and add chat models here.')}</p>
      )}
      <div className="grid-2">
        <Field label={t('Base URL')}>
          <input value={model.baseUrl} placeholder="http://127.0.0.1:8000/v1" onChange={(e) => onChange({ ...model, baseUrl: e.target.value })} />
        </Field>
        <Field label={t('Model ID')}>
          <input value={model.model} placeholder="qwen3-8b" onChange={(e) => onChange({ ...model, model: e.target.value })} />
        </Field>
        <Field label={t('Description')} hint={t('The router reads this to choose a model.')}>
          <input value={model.description} onChange={(e) => onChange({ ...model, description: e.target.value })} />
        </Field>
        <Field label={t('API key')}>
          <KeyInput value={model.apiKey} placeholder={t('Optional')} onChange={(v) => onChange({ ...model, apiKey: v })} />
        </Field>
        <Field label={t('Inputs')}>
          <div className="chips">
            <span className="chip on locked">{t('Text')}</span>
            {(['image', 'video'] as Kind[]).map((k) => (
              <button key={k} className={'chip' + (model.inputs.includes(k) ? ' on' : '')} onClick={() => toggle(k)}>
                {k === 'image' ? t('Image') : t('Video')}
              </button>
            ))}
          </div>
        </Field>
        <Field label={t('Text budget (bytes)')} hint={t('History is trimmed to fit this budget.')}>
          <input type="number" min={512} step={1000} value={model.textBudgetBytes} onChange={(e) => onChange({ ...model, textBudgetBytes: Number(e.target.value) })} />
        </Field>
        <Field label={t('Tool calling')} hint={t('Turn on if the model supports OpenAI function calling. With tools on, routing prefers these models.')}>
          <div className="chips">
            <button className={'chip' + (model.tools ? ' on' : '')} onClick={() => onChange({ ...model, tools: !model.tools })}>
              <Wrench size={12} /> {model.tools ? t('Supported') : t('Not supported')}
            </button>
          </div>
        </Field>
      </div>
    </div>
  );
}

const IMPORT_EXAMPLE = '{\n  "mcpServers": {\n    "filesystem": { "command": "npx", "args": ["-y", "@modelcontextprotocol/server-filesystem", "~/Documents"] }\n  }\n}';
const lines = (text: string) => text.split('\n').map((l) => l.trim()).filter(Boolean);
function parsePairs(text: string, sep: '=' | ':') {
  const out: Record<string, string> = {};
  for (const line of lines(text)) {
    const at = line.indexOf(sep);
    if (at > 0) out[line.slice(0, at).trim()] = line.slice(at + 1).trim();
  }
  return out;
}
const formatPairs = (pairs: Record<string, string> | undefined, sep: string) =>
  Object.entries(pairs ?? {}).map(([k, v]) => k + sep + v).join('\n');

/** Function names are built from the server ID, so keep it short and plain. */
export function serverIds(servers: McpServer[]) {
  const taken = new Set<string>();
  return servers.map((s) => {
    const base = (s.name || 'server').toLowerCase().replace(/[^a-z0-9_-]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 24) || 'server';
    let id = base;
    for (let i = 2; taken.has(id); i++) id = base + '-' + i;
    taken.add(id);
    return { ...s, id };
  });
}

/** Read the common `{ "mcpServers": { name: { command, args, env } | { url, headers } } }` format. */
export function importServers(json: string): McpServer[] {
  const parsed = JSON.parse(json);
  const map = parsed?.mcpServers ?? parsed?.servers ?? parsed;
  if (!map || typeof map !== 'object' || Array.isArray(map)) throw new Error('Expected an object of servers');
  return Object.entries(map as Record<string, any>).map(([name, cfg]) => {
    const strings = (o: unknown) => Object.fromEntries(Object.entries((o ?? {}) as object).map(([k, v]) => [k, String(v)]));
    if (typeof cfg?.url === 'string')
      return { id: '', name, transport: 'http', url: cfg.url, headers: strings(cfg.headers), enabled: true, confirm: true };
    if (typeof cfg?.command === 'string')
      return { id: '', name, transport: 'stdio', command: cfg.command, args: (cfg.args ?? []).map(String), env: strings(cfg.env), enabled: true, confirm: true };
    throw new Error(name + ' has neither a command nor a url');
  });
}

function TextList(props: { value: string; onCommit(text: string): void; placeholder: string; rows?: number }) {
  // Edit as free text and parse on blur, so half-typed lines are not lost.
  const [text, setText] = useState(props.value);
  useEffect(() => setText(props.value), [props.value]);
  return (
    <textarea
      className="mono"
      rows={props.rows ?? 2}
      value={text}
      placeholder={props.placeholder}
      spellCheck={false}
      onChange={(e) => setText(e.target.value)}
      onBlur={() => props.onCommit(text)}
    />
  );
}

function ServerTest({ id, dirty }: { id: string; dirty: boolean }) {
  const t = useT();
  const [state, setState] = useState<{ busy?: boolean; tools?: { name: string; description: string }[]; error?: string }>({});
  useEffect(() => setState({}), [dirty]);
  return (
    <div className="server-test">
      <div className="probe">
        <button
          className="button ghost small"
          disabled={state.busy || dirty}
          title={dirty ? t('Save changes first') : undefined}
          onClick={async () => {
            setState({ busy: true });
            try {
              setState({ tools: await api.testMcp(id) });
            } catch (err) {
              setState({ error: (err as Error).message });
            }
          }}
        >
          {state.busy ? <Loader2 size={14} className="spin" /> : null}
          {t('Connect and list tools')}
        </button>
        {state.tools && <span className="probe-result ok"><CheckCircle2 size={14} /> {t('{n} tools', { n: state.tools.length })}</span>}
        {state.error && <span className="probe-result bad"><XCircle size={14} /> {state.error}</span>}
      </div>
      {state.tools && state.tools.length > 0 && (
        <ul className="tool-list">
          {state.tools.map((tool) => (
            <li key={tool.name}><code>{tool.name}</code><span>{tool.description}</span></li>
          ))}
        </ul>
      )}
    </div>
  );
}

function ServerEditor({ server, dirty, onChange, onRemove }: { server: McpServer; dirty: boolean; onChange(s: McpServer): void; onRemove(): void }) {
  const t = useT();
  return (
    <div className="card model-card">
      <div className="card-head">
        <Plug size={16} />
        <input className="inline-title" value={server.name} placeholder={t('Server name')} onChange={(e) => onChange({ ...server, name: e.target.value })} />
        <label className="mini-toggle">
          <input type="checkbox" checked={server.enabled !== false} onChange={(e) => onChange({ ...server, enabled: e.target.checked })} />
          {t('Enabled')}
        </label>
        <button className="icon-button small" title={t('Remove')} onClick={onRemove}><Trash2 size={14} /></button>
      </div>
      <Segmented value={server.transport} onChange={(transport) => onChange({ ...server, transport })} options={[
        { value: 'stdio', label: t('Local command (stdio)') }, { value: 'http', label: t('Remote URL (HTTP)') },
      ]} />
      {server.transport === 'stdio' ? (
        <div className="grid-2">
          <Field label={t('Command')}>
            <input value={server.command ?? ''} placeholder="npx" spellCheck={false} onChange={(e) => onChange({ ...server, command: e.target.value })} />
          </Field>
          <Field label={t('Arguments')} hint={t('One per line.')}>
            <TextList value={(server.args ?? []).join('\n')} placeholder={'-y\n@modelcontextprotocol/server-filesystem\n~/Documents'} rows={3}
              onCommit={(text) => onChange({ ...server, args: lines(text) })} />
          </Field>
          <Field label={t('Environment')} hint={t('KEY=value, one per line. Stored encrypted.')}>
            <TextList value={formatPairs(server.env, '=')} placeholder="GITHUB_TOKEN=…"
              onCommit={(text) => onChange({ ...server, env: parsePairs(text, '=') })} />
          </Field>
        </div>
      ) : (
        <div className="grid-2">
          <Field label={t('URL')}>
            <input value={server.url ?? ''} placeholder="https://example.com/mcp" spellCheck={false} onChange={(e) => onChange({ ...server, url: e.target.value })} />
          </Field>
          <Field label={t('Headers')} hint={t('Name: value, one per line. Stored encrypted.')}>
            <TextList value={formatPairs(server.headers, ': ')} placeholder="Authorization: Bearer …"
              onCommit={(text) => onChange({ ...server, headers: parsePairs(text, ':') })} />
          </Field>
        </div>
      )}
      <Toggle label={t('Ask before each tool call')} hint={t('Show the arguments and wait for Allow. Turn off only for servers you trust.')}
        checked={server.confirm !== false} onChange={(confirm) => onChange({ ...server, confirm })} />
      <ServerTest id={server.previousId ?? server.id} dirty={dirty} />
    </div>
  );
}

export function SettingsDialog(props: { settings: Settings; initialTab?: string; update: UpdateState | null; onClose(): void; onSaved(s: Settings): void }) {
  const t = useT();
  const [tab, setTab] = useState<Tab>((props.initialTab as Tab) || 'general');
  // previousId lets the main process keep a stored key when an alias is renamed.
  const [draft, setDraft] = useState<Settings>(() => {
    const copy = structuredClone(props.settings);
    return {
      ...copy,
      models: copy.models.map((m) => ({ ...m, previousId: m.id })),
      mcpServers: copy.mcpServers.map((s) => ({ ...s, previousId: s.id })),
    };
  });
  const [importText, setImportText] = useState<string | null>(null);
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  const [info, setInfo] = useState<{ version: string; dataDir: string; home?: string }>();
  const strip = (s: Settings) => JSON.stringify({
    ...s,
    models: s.models.map(({ previousId, ...m }) => m),
    mcpServers: s.mcpServers.map(({ previousId, ...m }) => m),
  });
  const dirty = strip(draft) !== strip(props.settings);

  useEffect(() => {
    api.info().then(setInfo).catch(() => {});
    const esc = (e: KeyboardEvent) => e.key === 'Escape' && props.onClose();
    window.addEventListener('keydown', esc);
    return () => window.removeEventListener('keydown', esc);
  }, []);

  const set = (patch: Partial<Settings>) => setDraft((d) => ({ ...d, ...patch }));
  const setProvider = <B extends Backend>(b: B, patch: Partial<Settings['providers'][B]>) =>
    setDraft((d) => ({ ...d, providers: { ...d.providers, [b]: { ...d.providers[b], ...patch } } }));

  async function save() {
    const ids = draft.models.map((m) => m.id);
    if (ids.some((id) => !id) || new Set(ids).size !== ids.length) return setError(t('Each model needs a unique alias.'));
    for (const s of draft.mcpServers) {
      if (!s.name.trim()) return setError(t('Each MCP server needs a name.'));
      if (s.transport === 'stdio' ? !s.command?.trim() : !/^https?:\/\//.test(s.url ?? ''))
        return setError(t('{name} needs a command or an http(s) URL.', { name: s.name }));
    }
    setSaving(true);
    setError('');
    try {
      props.onSaved(await api.saveSettings({ ...draft, mcpServers: serverIds(draft.mcpServers) }));
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setSaving(false);
    }
  }

  const tabs: { id: Tab; label: string; icon: React.ReactNode }[] = [
    { id: 'general', label: t('General'), icon: <SlidersHorizontal size={16} /> },
    { id: 'backends', label: t('Backends'), icon: <Cloud size={16} /> },
    { id: 'models', label: t('Model pool'), icon: <Cpu size={16} /> },
    { id: 'tools', label: t('Tools'), icon: <Wrench size={16} /> },
    { id: 'assistants', label: t('Assistants'), icon: <Bot size={16} /> },
    { id: 'about', label: t('About'), icon: <Info size={16} /> },
  ];

  return (
    <div className="modal-backdrop" onMouseDown={(e) => e.target === e.currentTarget && props.onClose()}>
      <div className="modal settings" role="dialog" aria-label={t('Settings')}>
        <nav className="settings-nav">
          <h2>{t('Settings')}</h2>
          {tabs.map((x) => (
            <button key={x.id} className={'nav-item' + (tab === x.id ? ' active' : '')} onClick={() => setTab(x.id)}>
              {x.icon}
              <span>{x.label}</span>
            </button>
          ))}
        </nav>
        <section className="settings-body">
          <button className="icon-button close" title={t('Close')} onClick={props.onClose}><X size={18} /></button>
          <div className="settings-scroll">
            {tab === 'general' && (
              <>
                <h3>{t('General')}</h3>
                <Field label={t('Language')}>
                  <Segmented value={draft.language} onChange={(language) => set({ language })} options={[{ value: 'en', label: 'English' }, { value: 'zh-CN', label: '简体中文' }]} />
                </Field>
                <Field label={t('Appearance')}>
                  <Segmented value={draft.theme} onChange={(theme) => set({ theme })} options={[
                    { value: 'system', label: t('System') }, { value: 'light', label: t('Light') }, { value: 'dark', label: t('Dark') },
                  ]} />
                </Field>
                <Field label={t('Default backend for new chats')}>
                  <Segmented value={draft.backend} onChange={(backend) => set({ backend })} options={[
                    { value: 'vllm', label: t('System Duo') }, { value: 'typesafe', label: t('TypeSafe Jev') }, { value: 'local', label: t('Local pool') },
                  ]} />
                </Field>
                <div className="divider" />
                <Toggle label={t('Stream responses')} hint={t('Show the answer as it is written.')} checked={draft.stream} onChange={(stream) => set({ stream })} />
                <Toggle label={t('Show routing details')} hint={t('Ask System Duo for its routing headers and show them under each answer.')} checked={draft.showRouting} onChange={(showRouting) => set({ showRouting })} />
                <Toggle label={t('Send with Enter')} hint={t('Otherwise send with Ctrl or ⌘ + Enter.')} checked={draft.sendOnEnter} onChange={(sendOnEnter) => set({ sendOnEnter })} />
              </>
            )}

            {tab === 'backends' && (
              <>
                <h3>{t('Backends')}</h3>
                <p className="section-intro">{t('Keys are encrypted with your system keychain and never leave this computer except to the endpoint you set.')}</p>
                <div className="card">
                  <div className="card-head"><Cloud size={16} /><strong>{t('System Duo')}</strong><span className="tag">vLLM Semantic Router</span></div>
                  <p className="card-text">{t('Hosted at app.vllm-sr.ai, or point it at your own semantic-router deployment.')}</p>
                  <div className="grid-2">
                    <Field label={t('Base URL')}><input value={draft.providers.vllm.baseUrl} onChange={(e) => setProvider('vllm', { baseUrl: e.target.value })} /></Field>
                    <Field label={t('API key')}><KeyInput value={draft.providers.vllm.apiKey} onChange={(apiKey) => setProvider('vllm', { apiKey })} /></Field>
                  </div>
                  <Probe backend="vllm" dirty={dirty} />
                </div>
                <div className="card">
                  <div className="card-head"><Sparkles size={16} /><strong>{t('TypeSafe Jev')}</strong><span className="tag">jev-latest</span></div>
                  <p className="card-text">{t('Jev (jev-latest) is a System One model: it answers typed questions over POST /systemone and does not generate text. In chat it picks one of the models in your model pool; on the Decisions page it answers directly.')}</p>
                  <div className="grid-2">
                    <Field label={t('Base URL')}><input value={draft.providers.typesafe.baseUrl} onChange={(e) => setProvider('typesafe', { baseUrl: e.target.value })} /></Field>
                    <Field label={t('API key')}><KeyInput value={draft.providers.typesafe.apiKey} onChange={(apiKey) => setProvider('typesafe', { apiKey })} /></Field>
                  </div>
                  <Probe backend="typesafe" dirty={dirty} />
                </div>
                <div className="card">
                  <div className="card-head"><Server size={16} /><strong>{t('Local router')}</strong><span className="tag">{t('optional')}</span></div>
                  <p className="card-text">{t('A System One endpoint or a chat model that returns one model alias. Leave empty to pick models by hand.')}</p>
                  <div className="grid-2">
                    <Field label={t('Base URL')}><input value={draft.providers.local.baseUrl} placeholder="http://127.0.0.1:8009/v1" onChange={(e) => setProvider('local', { baseUrl: e.target.value })} /></Field>
                    <Field label={t('Model ID')}><input value={draft.providers.local.model} placeholder="kev-latest" onChange={(e) => setProvider('local', { model: e.target.value })} /></Field>
                    <Field label={t('Protocol')}>
                      <Segmented value={draft.providers.local.protocol} onChange={(protocol) => setProvider('local', { protocol })} options={[
                        { value: 'systemone', label: 'System One' }, { value: 'chat', label: 'Chat Completions' },
                      ]} />
                    </Field>
                    <Field label={t('API key')}><KeyInput value={draft.providers.local.apiKey} placeholder={t('Optional')} onChange={(apiKey) => setProvider('local', { apiKey })} /></Field>
                  </div>
                  <Probe backend="local" dirty={dirty} />
                </div>
              </>
            )}

            {tab === 'models' && (
              <>
                <h3>{t('Model pool')}</h3>
                <p className="section-intro">{t('OpenAI-compatible models used by the TypeSafe and Local backends. Each turn only goes to models that can read its attachments.')}</p>
                {draft.models.map((m, i) => (
                  <ModelEditor
                    key={i}
                    model={m}
                    onChange={(next) => set({ models: draft.models.map((x, j) => (j === i ? next : x)) })}
                    onRemove={() => set({ models: draft.models.filter((_, j) => j !== i) })}
                  />
                ))}
                <button
                  className="button dashed"
                  onClick={() => set({ models: [...draft.models, {
                    id: 'model-' + (draft.models.length + 1), baseUrl: '', model: '', description: '', inputs: ['text'],
                    textBudgetBytes: 16000, apiKey: '', enabled: true,
                  }] })}
                >
                  <Plus size={15} /> {t('Add model')}
                </button>
              </>
            )}

            {tab === 'tools' && (
              <>
                <h3>{t('Tools')}</h3>
                <p className="section-intro">{t('Built-in web search, plus Model Context Protocol (MCP) servers for files and your own services. Tools go to System Duo and to pool models marked for tool calling.')}</p>
                <Toggle label={t('Let models use tools')} hint={t('Turn off to chat without any tools.')} checked={draft.toolsEnabled} onChange={(toolsEnabled) => set({ toolsEnabled })} />
                <Toggle label={t('Run tools without asking')} hint={t('Every tool call runs right away, on all servers. Only turn this on if you trust the servers you added.')}
                  checked={draft.autoApproveTools} onChange={(autoApproveTools) => set({ autoApproveTools })} />
                <div className="card">
                  <div className="card-head"><Globe size={16} /><strong>{t('Web search and page reading')}</strong><span className="tag">{t('built in')}</span>
                    <label className="mini-toggle">
                      <input type="checkbox" checked={draft.webTools.enabled} onChange={(e) => set({ webTools: { ...draft.webTools, enabled: e.target.checked } })} />
                      {t('Enabled')}
                    </label>
                  </div>
                  <p className="card-text">{t('Gives models web_search and fetch_page, so they can look up news, weather or docs with no setup.')}</p>
                  <div className="grid-2">
                    <Field label={t('Search provider')} hint={draft.webTools.provider === 'auto' ? t('No key needed: tries Bing, then DuckDuckGo.') : undefined}>
                      <select value={draft.webTools.provider} onChange={(e) => set({ webTools: { ...draft.webTools, provider: e.target.value as SearchProvider } })}>
                        <option value="auto">{t('Automatic (no key)')}</option>
                        <option value="bing">Bing</option>
                        <option value="duckduckgo">DuckDuckGo</option>
                        <option value="tavily">Tavily (API key)</option>
                        <option value="brave">Brave Search (API key)</option>
                        <option value="searxng">SearXNG (URL)</option>
                      </select>
                    </Field>
                    {(draft.webTools.provider === 'tavily' || draft.webTools.provider === 'brave') && (
                      <Field label={t('API key')}>
                        <KeyInput value={draft.webTools.apiKey} onChange={(apiKey) => set({ webTools: { ...draft.webTools, apiKey } })} />
                      </Field>
                    )}
                    {draft.webTools.provider === 'searxng' && (
                      <Field label={t('SearXNG URL')} hint={t('The instance must allow format=json.')}>
                        <input value={draft.webTools.baseUrl} placeholder="https://searx.example.org" onChange={(e) => set({ webTools: { ...draft.webTools, baseUrl: e.target.value } })} />
                      </Field>
                    )}
                  </div>
                  <Toggle label={t('Ask before web requests')} hint={t('Off by default: searching and reading public pages does not change anything.')}
                    checked={draft.webTools.confirm} onChange={(confirm) => set({ webTools: { ...draft.webTools, confirm } })} />
                </div>
                <div className="card">
                  <div className="card-head"><FolderOpen size={16} /><strong>{t('Files and commands')}</strong><span className="tag">{t('built in')}</span>
                    <label className="mini-toggle">
                      <input type="checkbox" checked={draft.localTools.enabled} onChange={(e) => set({ localTools: { ...draft.localTools, enabled: e.target.checked } })} />
                      {t('Enabled')}
                    </label>
                  </div>
                  <p className="card-text">{t('read_file, write_file, edit_file, list_directory, find_files, search_files and run_command. They only reach the working folder below.')}</p>
                  <Field label={t('Working folder')} hint={t('Leave empty to use your home folder.')}>
                    <div className="folder-row">
                      <input value={draft.localTools.folder} placeholder={info?.home ?? '~'} spellCheck={false}
                        onChange={(e) => set({ localTools: { ...draft.localTools, folder: e.target.value } })} />
                      <button className="button ghost small" onClick={async () => {
                        const folder = await api.pickFolder(draft.localTools.folder || undefined);
                        if (folder) set({ localTools: { ...draft.localTools, folder } });
                      }}>{t('Choose…')}</button>
                    </div>
                  </Field>
                  <Toggle label={t('Allow shell commands')} hint={t('Lets the model run scripts, builds and command-line tools in the working folder.')}
                    checked={draft.localTools.commands} onChange={(commands) => set({ localTools: { ...draft.localTools, commands } })} />
                  <Toggle label={t('Ask before writing files or running commands')} hint={t('Reading and searching never ask. Always allow above overrides this.')}
                    checked={draft.localTools.confirmWrites} onChange={(confirmWrites) => set({ localTools: { ...draft.localTools, confirmWrites } })} />
                </div>
                <h4 className="subhead">{t('MCP servers')}</h4>
                {draft.mcpServers.map((s, i) => (
                  <ServerEditor
                    key={i}
                    server={s}
                    dirty={dirty || !s.previousId}
                    onChange={(next) => set({ mcpServers: draft.mcpServers.map((x, j) => (j === i ? next : x)) })}
                    onRemove={() => set({ mcpServers: draft.mcpServers.filter((_, j) => j !== i) })}
                  />
                ))}
                {importText !== null && (
                  <div className="card">
                    <Field label={t('Paste an mcpServers JSON config')} hint={t('The format used by most MCP server READMEs.')}>
                      <textarea className="mono" rows={6} value={importText} spellCheck={false}
                        placeholder={IMPORT_EXAMPLE}
                        onChange={(e) => setImportText(e.target.value)} />
                    </Field>
                    <div className="edit-actions">
                      <button className="button ghost small" onClick={() => setImportText(null)}>{t('Cancel')}</button>
                      <button className="button primary small" onClick={() => {
                        try {
                          set({ mcpServers: [...draft.mcpServers, ...importServers(importText)] });
                          setImportText(null);
                          setError('');
                        } catch (err) {
                          setError(t('Could not read that JSON: {msg}', { msg: (err as Error).message }));
                        }
                      }}>{t('Import')}</button>
                    </div>
                  </div>
                )}
                <div className="button-row">
                  <button
                    className="button dashed"
                    onClick={() => set({ mcpServers: [...draft.mcpServers, {
                      id: '', name: t('New server'), transport: 'stdio', command: '', args: [], env: {}, enabled: true, confirm: true,
                    }] })}
                  >
                    <Plus size={15} /> {t('Add server')}
                  </button>
                  {importText === null && (
                    <button className="button dashed" onClick={() => setImportText('')}>
                      <ClipboardPaste size={15} /> {t('Import JSON')}
                    </button>
                  )}
                </div>
              </>
            )}

            {tab === 'assistants' && (
              <>
                <h3>{t('Assistants')}</h3>
                <p className="section-intro">{t('An assistant adds a system prompt to every turn. Pick one per chat from the composer.')}</p>
                {draft.assistants.map((a: Assistant, i) => (
                  <div className="card" key={a.id}>
                    <div className="card-head">
                      <input className="emoji-input" value={a.icon} maxLength={2} onChange={(e) => set({ assistants: draft.assistants.map((x, j) => (j === i ? { ...x, icon: e.target.value } : x)) })} />
                      <input className="inline-title" value={a.name} onChange={(e) => set({ assistants: draft.assistants.map((x, j) => (j === i ? { ...x, name: e.target.value } : x)) })} />
                      {draft.assistants.length > 1 && (
                        <button className="icon-button small" title={t('Remove')} onClick={() => set({ assistants: draft.assistants.filter((_, j) => j !== i) })}><Trash2 size={14} /></button>
                      )}
                    </div>
                    <textarea
                      rows={3}
                      value={a.prompt}
                      placeholder={t('System prompt (optional)')}
                      onChange={(e) => set({ assistants: draft.assistants.map((x, j) => (j === i ? { ...x, prompt: e.target.value } : x)) })}
                    />
                  </div>
                ))}
                <button className="button dashed" onClick={() => set({ assistants: [...draft.assistants, { id: newId(), name: t('New assistant'), icon: '✦', prompt: '' }] })}>
                  <Plus size={15} /> {t('Add assistant')}
                </button>
              </>
            )}

            {tab === 'about' && (
              <>
                <h3>{t('About')}</h3>
                <div className="about">
                  <div className="empty-mark">J</div>
                  <div>
                    <strong>Jev Duo</strong>
                    <p className="muted">{t('Version')} {info?.version ?? '—'} · MIT</p>
                  </div>
                </div>
                <div className="card update-card">
                  <div className="update-row">
                    <span className="update-status">{updateText(props.update, t) || t('Version {v}', { v: info?.version ?? '' })}</span>
                    {props.update?.status === 'ready' || props.update?.status === 'available' ? (
                      <button className="button primary small" onClick={() => api.installUpdate()}>
                        {props.update.status === 'ready' ? t('Restart and update') : t('Download')}
                      </button>
                    ) : (
                      <button className="button ghost small" disabled={props.update?.status === 'checking' || props.update?.status === 'downloading'} onClick={() => api.checkUpdate()}>
                        {t('Check for updates')}
                      </button>
                    )}
                  </div>
                  {props.update?.status === 'downloading' && <div className="meter"><span style={{ width: (props.update.percent ?? 0) + '%' }} /></div>}
                  <Toggle label={t('Update automatically')} hint={t('Check every hour and download new versions in the background, then ask you to restart.')}
                    checked={draft.autoUpdate !== false} onChange={(autoUpdate) => set({ autoUpdate })} />
                </div>
                <p className="section-intro">{t('An open-source desktop agent client for System Duo (vLLM Semantic Router), TypeSafe Jev and self-hosted model pools.')}</p>
                <Field label={t('Conversation archive')} hint={t('Shared with the jev-duo CLI. Contains your messages and attachments.')}>
                  <code className="path">{info?.dataDir ?? '~/.jev-duo'}</code>
                </Field>
                <div className="link-list">
                  <button onClick={() => api.open('https://github.com/yiminghub2024/jev-duo-agent')}><ExternalLink size={14} /> GitHub</button>
                  <button onClick={() => api.open('https://github.com/vllm-project/semantic-router')}><ExternalLink size={14} /> vLLM Semantic Router</button>
                  <button onClick={() => api.open('https://docs.typesafe.ai/introduction')}><ExternalLink size={14} /> TypeSafe Jev</button>
                </div>
              </>
            )}
          </div>
          <footer className="settings-footer">
            {error && <span className="form-error">{error}</span>}
            <button className="button ghost" onClick={props.onClose}>{dirty ? t('Discard') : t('Close')}</button>
            <button className="button primary" disabled={!dirty || saving} onClick={save}>{t('Save')}</button>
          </footer>
        </section>
      </div>
    </div>
  );
}
