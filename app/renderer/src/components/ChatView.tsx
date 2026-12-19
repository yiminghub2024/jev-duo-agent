import { useEffect, useMemo, useRef, useState } from 'react';
import { Cloud, Cpu, Download, ImageIcon, KeyRound, Server, Sparkles, Globe, Type, Video, Wrench } from 'lucide-react';
import {
  api, newId, type Backend, type Conversation, type ConversationSettings, type PendingFile, type Settings, type ToolCall, type Turn,
} from '../api';
import { useT, type T } from '../i18n';
import { Composer, filesFromBrowser } from './Composer';
import { Dropdown, type Option } from './Dropdown';
import { AssistantMessage, UserMessage } from './Message';

export const backendLabel = (b: string, t: T) =>
  ({ vllm: t('System Duo'), typesafe: t('TypeSafe Jev'), local: t('Local pool') })[b] ?? b;

export function backendOptions(t: T): Option<Backend>[] {
  return [
    { value: 'vllm', label: t('System Duo'), description: t('vLLM Semantic Router picks the model for each turn'), icon: <Cloud size={15} /> },
    { value: 'typesafe', label: t('TypeSafe Jev'), description: t('System One model: jev-latest routes to your own chat models'), icon: <Sparkles size={15} /> },
    { value: 'local', label: t('Local pool'), description: t('Your System One router and self-hosted models'), icon: <Server size={15} /> },
  ];
}

/** Explain common core errors in the user's language. */
export function friendlyError(message: string, t: T, backend?: Backend) {
  if (backend === 'vllm' && /No configured model supports this input/.test(message))
    return t('System Duo reads text and images only. For video, switch to Local pool with a video model.');
  if (/points to TypeSafe Jev/.test(message))
    return t('A model in your pool points to TypeSafe Jev, which only answers typed questions and cannot write replies. Remove it from Settings > Model pool and add a chat model.');
  if (/has no \/chat\/completions endpoint/.test(message))
    return t('That model has no chat endpoint. Models in the pool must be OpenAI-compatible chat models.');
  if (/^Set [A-Z_]+ for /.test(message) || /HTTP 401/.test(message)) return t('Add a valid API key for this backend in Settings.');
  if (/fetch failed|ECONNREFUSED|ENOTFOUND/.test(message)) return t('Could not reach the service. Check the endpoint in Settings.');
  return t(message);
}

interface Pending {
  requestId: string;
  prompt: string;
  files: PendingFile[];
  reply: string;
  model?: string;
  error?: string;
  tools: ToolCall[];
  notices: string[];
  replaceLast: boolean;
}

interface Props {
  session: string;
  conversation?: Conversation;
  settings: Settings;
  onChanged(): void;
  onOpenSettings(tab?: string): void;
  onSettings?(settings: Settings): void;
}

export function ChatView({ session, conversation, settings, onChanged, onOpenSettings, onSettings }: Props) {
  const t = useT();
  const [turns, setTurns] = useState<Turn[]>([]);
  const [input, setInput] = useState('');
  const [files, setFiles] = useState<PendingFile[]>([]);
  const [pending, setPending] = useState<Pending | null>(null);
  const [dragging, setDragging] = useState(false);
  const [draft, setDraft] = useState<ConversationSettings>({});
  const scroller = useRef<HTMLDivElement>(null);
  const stick = useRef(true);

  const conv: ConversationSettings = { ...draft, ...conversation?.settings };
  const backend: Backend = conv.backend ?? settings.backend;
  const assistantId = conv.assistantId ?? settings.assistants[0]?.id;

  useEffect(() => {
    setTurns([]);
    api.history(session).then(setTurns).catch(() => setTurns([]));
  }, [session]);

  useEffect(() => {
    const el = scroller.current;
    if (el && stick.current) el.scrollTop = el.scrollHeight;
  }, [turns, pending?.reply, pending?.error, pending?.model, pending?.tools]);

  async function updateConv(next: ConversationSettings) {
    const merged = { ...conv, ...next };
    if (conversation) {
      await api.saveConversation(session, { settings: merged });
      onChanged();
    } else setDraft(merged);
  }

  const modelOptions = useMemo<Option<string>[]>(() => {
    if (backend === 'vllm')
      return [{ value: 'auto', label: 'vllm-sr/auto', description: t('The semantic router selects the model'), icon: <Sparkles size={15} /> }];
    const icons = (inputs: string[]) => (
      <span className="input-icons">
        <Type size={12} />
        {inputs.includes('image') && <ImageIcon size={12} />}
        {inputs.includes('video') && <Video size={12} />}
      </span>
    );
    return [
      backend === 'typesafe'
        ? { value: 'auto', label: t('Jev routing'), description: t('jev-latest picks one of your models each turn'), icon: <Sparkles size={15} /> }
        : { value: 'auto', label: t('Auto'), description: t('Your router picks the best model each turn'), icon: <Sparkles size={15} /> },
      ...settings.models.filter((m) => m.enabled !== false).map((m) => ({
        value: m.id, label: m.id, description: (m.description || m.model), icon: <Cpu size={15} />, extra: icons(m.inputs),
      })),
    ];
  }, [backend, settings.models, t]);
  const model = modelOptions.some((o) => o.value === conv.model) ? conv.model! : 'auto';

  const hasModels = settings.models.some((m) => m.enabled !== false);
  const missing =
    backend !== 'local' && !settings.providers[backend].apiKey
      ? { text: t('Add your {name} API key to start chatting.', { name: backendLabel(backend, t) }), tab: 'backends' }
      : backend === 'typesafe' && !hasModels
        ? { text: t('TypeSafe Jev picks a model but does not write replies. Add chat models for it to route to.'), tab: 'models' }
        : backend === 'local' && !hasModels
          ? { text: t('Add at least one model to your local pool.'), tab: 'models' }
          : null;

  async function run(prompt: string, sendFiles: PendingFile[], replaceLast: boolean) {
    const requestId = newId();
    stick.current = true;
    setPending({ requestId, prompt, files: sendFiles, reply: '', tools: [], notices: [], replaceLast });
    const off = api.onChatEvent((e) => {
      if (e.requestId !== requestId) return;
      setPending((p) => {
        if (!p) return p;
        switch (e.type) {
          case 'route': return { ...p, model: e.model };
          case 'delta': return { ...p, reply: p.reply + e.text };
          case 'notice': return { ...p, notices: [...p.notices, e.text] };
          case 'tool': {
            const known = p.tools.some((c) => c.id === e.call.id);
            return { ...p, tools: known ? p.tools.map((c) => (c.id === e.call.id ? e.call : c)) : [...p.tools, e.call] };
          }
        }
      });
    });
    try {
      if (!conversation) {
        const title = prompt.replace(/\s+/g, ' ').slice(0, 60);
        await api.saveConversation(session, { settings: conv, title });
        onChanged();
      }
      await api.send({
        requestId, session, prompt, backend, model, assistantId, replaceLast,
        attachments: sendFiles.map((f) =>
          f.digest ? { digest: f.digest, mime: f.mime } : f.path ? { path: f.path } : { mime: f.mime, data: f.data }),
      });
      setTurns(await api.history(session));
      setPending(null);
    } catch (err) {
      setPending((p) => p && { ...p, error: friendlyError((err as Error).message, t, backend) });
    } finally {
      off();
      onChanged();
    }
  }

  function send() {
    const prompt = input.trim();
    if (!prompt || (pending && !pending.error)) return;
    setInput('');
    setFiles([]);
    run(prompt, files, false);
  }

  const last = turns.at(-1);
  const lastFiles = (turn: Turn): PendingFile[] =>
    turn.attachments.map((a) => ({ key: a.digest, name: a.kind, mime: a.mime, kind: a.kind, size: 0, digest: a.digest }));
  const shown = pending?.replaceLast ? turns.slice(0, -1) : turns;
  const busy = !!pending && !pending.error;
  const assistant = settings.assistants.find((a) => a.id === assistantId);

  const suggestions = [
    t('Summarize the key points of an image or chart'),
    t('Explain how semantic routing chooses a model'),
    t('Draft a short project update email'),
    t('Review this code snippet for bugs'),
  ];

  return (
    <main
      className="chat"
      onDragOver={(e) => { e.preventDefault(); setDragging(true); }}
      onDragLeave={(e) => { if (e.currentTarget === e.target) setDragging(false); }}
      onDrop={async (e) => {
        e.preventDefault();
        setDragging(false);
        const dropped = await filesFromBrowser(e.dataTransfer.files);
        setFiles((f) => [...f, ...dropped]);
      }}
    >
      <header className="chat-header drag">
        <div className="chat-title no-drag">{conversation?.title || t('New chat')}</div>
        <div className="header-controls no-drag">
          <Dropdown title={t('Backend')} value={backend} options={backendOptions(t)} onChange={(b) => updateConv({ backend: b, model: 'auto' })} align="right" />
          <Dropdown title={t('Model')} value={model} options={modelOptions} onChange={(m) => updateConv({ model: m })} align="right" />
          {conversation && turns.length > 0 && (
            <button className="icon-button" title={t('Export as Markdown')} onClick={() => api.exportConversation(session, conversation.title)}>
              <Download size={17} />
            </button>
          )}
        </div>
      </header>

      <div
        className="messages"
        ref={scroller}
        onScroll={(e) => {
          const el = e.currentTarget;
          stick.current = el.scrollHeight - el.scrollTop - el.clientHeight < 80;
        }}
      >
        {shown.length === 0 && !pending ? (
          <div className="empty">
            <div className="empty-mark">J</div>
            <h1>{t('How can I help today?')}</h1>
            <p className="empty-sub">
              {backendLabel(backend, t)} · {modelOptions.find((o) => o.value === model)?.label ?? model}
            </p>
            {missing ? (
              <button className="setup-callout" onClick={() => onOpenSettings(missing.tab)}>
                <KeyRound size={16} />
                <span>{missing.text}</span>
                <strong>{t('Open settings')}</strong>
              </button>
            ) : (
              <div className="suggestions">
                {suggestions.map((s) => (
                  <button key={s} className="suggestion" onClick={() => setInput(s)}>{s}</button>
                ))}
              </div>
            )}
          </div>
        ) : (
          <div className="thread">
            {shown.map((turn) => {
              const isLast = turn === last && !pending;
              return (
                <div key={turn.seq} className="turn">
                  <UserMessage
                    text={turn.prompt}
                    attachments={turn.attachments}
                    onEdit={isLast ? (text) => run(text, lastFiles(turn), true) : undefined}
                  />
                  <AssistantMessage
                    text={turn.reply}
                    model={turn.model}
                    backendLabel={backendLabel(turn.backend, t)}
                    routing={turn.routing}
                    tools={turn.tools}
                    onRegenerate={isLast ? () => run(turn.prompt, lastFiles(turn), true) : undefined}
                  />
                </div>
              );
            })}
            {pending && (
              <div className="turn">
                <UserMessage text={pending.prompt} pending={pending.files.filter((f) => !f.digest)} attachments={pending.files.filter((f) => f.digest).map((f) => ({ digest: f.digest!, mime: f.mime, kind: f.kind }))} />
                <AssistantMessage
                  text={pending.reply}
                  model={pending.model}
                  waiting={!pending.error && !pending.reply}
                  streaming={!pending.error && !!pending.reply}
                  error={pending.error}
                  tools={pending.tools}
                  notices={pending.notices}
                  onApprove={async (callId, allow, always) => {
                    setPending((p) => p && { ...p, tools: p.tools.map((c) => (c.id === callId ? { ...c, status: allow ? 'running' : 'denied' } : c)) });
                    const saved = await api.approve(pending.requestId, callId, allow, always);
                    if (saved) onSettings?.(saved);
                  }}
                  onRetry={() => run(pending.prompt, pending.files, pending.replaceLast)}
                />
              </div>
            )}
          </div>
        )}
      </div>

      <div className="composer-wrap">
        <Composer
          value={input}
          onChange={setInput}
          files={files}
          onFiles={setFiles}
          busy={busy}
          onSend={send}
          onStop={() => pending && api.abort(pending.requestId)}
          sendOnEnter={settings.sendOnEnter}
          placeholder={t('Message {name}…', { name: assistant?.name ? t(assistant.name) : 'Jev Duo' })}
          focusKey={session}
          footer={<>
            {(() => {
              const servers = settings.toolsEnabled ? settings.mcpServers.filter((s) => s.enabled !== false) : [];
              const web = settings.toolsEnabled && settings.webTools.enabled;
              const files = settings.toolsEnabled && settings.localTools.enabled;
              if (!web && !files && !servers.length)
                // Without this, models asked for live data tend to fake a tool call in plain text.
                return (
                  <button className="tools-pill off" title={t('No tools are connected, so the model cannot search or fetch live data.')} onClick={() => onOpenSettings('tools')}>
                    <Wrench size={14} />
                    <span>{settings.toolsEnabled ? t('No tools') : t('Tools off')}</span>
                  </button>
                );
              return (
                <button
                  className="tools-pill"
                  title={[web ? t('Web search') : '', files ? t('Files in {folder}', { folder: settings.localTools.folder || '~' }) : '', ...servers.map((s) => s.name)].filter(Boolean).join(', ')}
                  onClick={() => onOpenSettings('tools')}
                >
                  {web ? <Globe size={14} /> : <Wrench size={14} />}
                  <span>{[web ? t('Web') : '', files ? t('Files') : '', servers.length ? t('{n} MCP', { n: servers.length }) : ''].filter(Boolean).join(' · ')}</span>
                  {settings.autoApproveTools && <span className="tools-auto">{t('Auto-approve')}</span>}
                </button>
              );
            })()}
            {settings.assistants.length > 1 && (
              <Dropdown
                compact
                up
                title={t('Assistant')}
                value={assistantId}
                onChange={(id) => updateConv({ assistantId: id })}
                options={settings.assistants.map((a) => ({
                  value: a.id, label: t(a.name), description: a.prompt.slice(0, 80) || t('No system prompt'),
                  icon: <span className="assistant-icon">{a.icon || '✦'}</span>,
                }))}
              />
            )}
          </>}
        />
        <p className="composer-hint">{t('Earlier images and videos are never resent. Attach them again to look closer.')}</p>
      </div>

      {dragging && (
        <div className="drop-overlay">
          <div>
            <ImageIcon size={28} />
            <p>{t('Drop images or videos to attach')}</p>
          </div>
        </div>
      )}
    </main>
  );
}
