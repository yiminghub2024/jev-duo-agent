import { useEffect, useState } from 'react';
import { AlertCircle, AlertTriangle, Ban, Check, ChevronRight, Film, Loader2, Pencil, RotateCcw, Route, Wrench, X } from 'lucide-react';
import { api, type AttachmentRef, type PendingFile, type ToolCall } from '../api';
import { useT } from '../i18n';
import { CopyButton, Markdown } from './Markdown';

function StoredAttachment({ file }: { file: AttachmentRef }) {
  const t = useT();
  const [url, setUrl] = useState<string>();
  useEffect(() => {
    if (file.kind === 'image') api.attachment(file.digest, file.mime).then(setUrl).catch(() => {});
  }, [file.digest]);
  if (file.kind === 'image' && url) return <img className="message-image" src={url} alt="" />;
  return (
    <span className="message-file">
      <Film size={14} /> {file.kind === 'video' ? t('Video') : t('Image')}
    </span>
  );
}

export function UserMessage(props: {
  text: string;
  attachments?: AttachmentRef[];
  pending?: PendingFile[];
  onEdit?(text: string): void;
}) {
  const t = useT();
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(props.text);
  return (
    <div className="message user">
      {(props.attachments?.length || props.pending?.length) ? (
        <div className="message-attachments">
          {props.attachments?.map((a) => <StoredAttachment key={a.digest} file={a} />)}
          {props.pending?.map((f) =>
            f.preview ? <img key={f.key} className="message-image" src={f.preview} alt="" /> : (
              <span key={f.key} className="message-file"><Film size={14} /> {f.name}</span>
            ),
          )}
        </div>
      ) : null}
      {editing ? (
        <div className="edit-box">
          <textarea value={draft} autoFocus onChange={(e) => setDraft(e.target.value)} rows={Math.min(10, draft.split('\n').length + 1)} />
          <div className="edit-actions">
            <button className="button ghost" onClick={() => { setEditing(false); setDraft(props.text); }}>{t('Cancel')}</button>
            <button className="button primary" disabled={!draft.trim()} onClick={() => { setEditing(false); props.onEdit?.(draft); }}>
              {t('Save and resend')}
            </button>
          </div>
        </div>
      ) : (
        <div className="user-bubble-row">
          <div className="message-actions left">
            {props.onEdit && (
              <button className="icon-button small" title={t('Edit')} onClick={() => setEditing(true)}>
                <Pencil size={14} />
              </button>
            )}
            <CopyButton text={props.text} />
          </div>
          <div className="user-bubble">{props.text}</div>
        </div>
      )}
    </div>
  );
}

function RoutingCard({ routing, model }: { routing: { decision: string | null; trace: string | null }; model: string }) {
  const t = useT();
  return (
    <div className="routing-card">
      <div className="routing-row">
        <span className="routing-label">{t('Decision')}</span>
        <code>{routing.decision || '—'}</code>
      </div>
      <div className="routing-row">
        <span className="routing-label">{t('Selected model')}</span>
        <code>{model}</code>
      </div>
      <div className="routing-row column">
        <span className="routing-label">{t('Trace')}</span>
        {routing.trace ? <pre>{routing.trace}</pre> : <span className="muted">{t('No routing trace returned')}</span>}
      </div>
    </div>
  );
}

const pretty = (value: unknown) => {
  if (typeof value === 'string') return value;
  try { return JSON.stringify(value, null, 2); } catch { return String(value); }
};

function ToolCallRow({ call, onApprove }: { call: ToolCall; onApprove?(allow: boolean, always?: boolean): void }) {
  const t = useT();
  const asking = call.status === 'approval';
  const [open, setOpen] = useState(false);
  const expanded = open || asking;
  const status = {
    approval: <span className="tool-status ask">{t('Needs approval')}</span>,
    running: <Loader2 size={14} className="spin" />,
    done: <Check size={14} className="tool-ok" />,
    error: <X size={14} className="tool-bad" />,
    denied: <Ban size={14} className="tool-muted" />,
  }[call.status];
  return (
    <div className={'tool-call' + (asking ? ' asking' : '')}>
      <button className="tool-head" onClick={() => !asking && setOpen(!open)} aria-expanded={expanded}>
        <Wrench size={14} className="tool-icon" />
        <span className="tool-name">
          {call.server && <span className="tool-server">{call.server}</span>}
          <code>{call.tool || call.name}</code>
        </span>
        {status}
        {!asking && <ChevronRight size={14} className={'tool-chevron' + (open ? ' open' : '')} />}
      </button>
      {expanded && (
        <div className="tool-body">
          <div className="tool-label">{t('Arguments')}</div>
          <pre>{pretty(call.arguments) || '{}'}</pre>
          {call.result && !asking && (
            <>
              <div className="tool-label">{call.status === 'error' ? t('Error') : t('Result')}</div>
              <pre>{call.result}</pre>
            </>
          )}
          {asking && onApprove && (
            <div className="tool-approve">
              <span>{t('Allow {server} to run this tool?', { server: call.server || t('the server') })}</span>
              <button className="button ghost small" onClick={() => onApprove(false)}>{t('Deny')}</button>
              <button className="button ghost small" title={t('Run all tool calls without asking. You can turn this off in Settings > Tools (MCP).')}
                onClick={() => onApprove(true, true)}>{t('Always allow')}</button>
              <button className="button primary small" onClick={() => onApprove(true)}>{t('Allow')}</button>
            </div>
          )}
        </div>
      )}
    </div>
  );
}

export function ToolCalls(props: { calls: ToolCall[]; notices?: string[]; onApprove?(callId: string, allow: boolean, always?: boolean): void }) {
  if (!props.calls.length && !props.notices?.length) return null;
  return (
    <div className="tool-calls">
      {props.notices?.map((n, i) => (
        <div key={i} className="tool-notice"><AlertTriangle size={14} /> <span>{n}</span></div>
      ))}
      {props.calls.map((c) => (
        <ToolCallRow key={c.id} call={c} onApprove={props.onApprove && ((allow, always) => props.onApprove!(c.id, allow, always))} />
      ))}
    </div>
  );
}

export function AssistantMessage(props: {
  text: string;
  model?: string;
  backendLabel?: string;
  routing?: { decision: string | null; trace: string | null };
  tools?: ToolCall[];
  notices?: string[];
  onApprove?(callId: string, allow: boolean, always?: boolean): void;
  streaming?: boolean;
  waiting?: boolean;
  error?: string;
  onRegenerate?(): void;
  onRetry?(): void;
}) {
  const t = useT();
  const [showRoute, setShowRoute] = useState(false);
  return (
    <div className="message assistant">
      <div className="assistant-avatar">J</div>
      <div className="assistant-body">
        <ToolCalls calls={props.tools ?? []} notices={props.notices} onApprove={props.onApprove} />
        {props.waiting && !props.text ? (
          <div className="thinking">
            <span /><span /><span />
            <em>
              {props.tools?.some((c) => c.status === 'approval') ? t('Waiting for your approval…')
                : props.tools?.some((c) => c.status === 'running') ? t('Running tool…')
                : props.model ? t('Routed to {model}', { model: props.model }) : t('Choosing a model…')}
            </em>
          </div>
        ) : (
          props.text && <Markdown text={props.text + (props.streaming ? ' ▍' : '')} />
        )}
        {props.error && (
          <div className="error-card">
            <AlertCircle size={16} />
            <span>{props.error}</span>
            {props.onRetry && <button className="button ghost small" onClick={props.onRetry}>{t('Retry')}</button>}
          </div>
        )}
        {!props.streaming && !props.waiting && props.text && (
          <div className="message-meta">
            {props.model && <span className="model-badge">{props.model}</span>}
            {props.backendLabel && <span className="meta-text">{props.backendLabel}</span>}
            <div className="message-actions">
              <CopyButton text={props.text} />
              {props.onRegenerate && (
                <button className="icon-button small" title={t('Regenerate')} onClick={props.onRegenerate}>
                  <RotateCcw size={14} />
                </button>
              )}
              {props.routing && (
                <button
                  className={'icon-button small' + (showRoute ? ' on' : '')}
                  title={t('Routing details')}
                  onClick={() => setShowRoute(!showRoute)}
                >
                  <Route size={14} />
                  <span>{t('Routing')}</span>
                </button>
              )}
            </div>
          </div>
        )}
        {showRoute && props.routing && <RoutingCard routing={props.routing} model={props.model ?? ''} />}
      </div>
    </div>
  );
}
