import { useEffect, useState } from 'react';
import { AlertCircle, Film, Pencil, RotateCcw, Route } from 'lucide-react';
import { api, type AttachmentRef, type PendingFile } from '../api';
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

export function AssistantMessage(props: {
  text: string;
  model?: string;
  backendLabel?: string;
  routing?: { decision: string | null; trace: string | null };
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
        {props.waiting && !props.text ? (
          <div className="thinking">
            <span /><span /><span />
            <em>{props.model ? t('Routed to {model}', { model: props.model }) : t('Choosing a model…')}</em>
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
