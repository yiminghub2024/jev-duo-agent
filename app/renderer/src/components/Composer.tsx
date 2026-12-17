import { useEffect, useLayoutEffect, useRef } from 'react';
import { ArrowUp, Film, Paperclip, Square, X } from 'lucide-react';
import { api, newId, type Kind, type PendingFile } from '../api';
import { useT } from '../i18n';

const accepted: Record<string, string> = {
  'image/png': 'image', 'image/jpeg': 'image', 'image/webp': 'image',
  'video/mp4': 'video', 'video/webm': 'video', 'video/quicktime': 'video', 'video/x-matroska': 'video',
};

export const formatSize = (n: number) =>
  n < 1024 * 1024 ? Math.max(1, Math.round(n / 1024)) + ' KB' : (n / 1024 / 1024).toFixed(1) + ' MB';

/** Turn browser File objects (drop or paste) into composer attachments. */
export async function filesFromBrowser(list: FileList | File[]): Promise<PendingFile[]> {
  const out: PendingFile[] = [];
  for (const file of Array.from(list)) {
    const kind = accepted[file.type] as Kind | undefined;
    if (!kind) continue;
    const path = window.jev?.pathForFile(file) || undefined;
    const pending: PendingFile = { key: newId(), name: file.name || 'pasted-image.png', mime: file.type, kind, size: file.size, path };
    if (!path) pending.data = new Uint8Array(await file.arrayBuffer());
    if (kind === 'image') pending.preview = URL.createObjectURL(file);
    out.push(pending);
  }
  return out;
}

interface Props {
  value: string;
  onChange(v: string): void;
  files: PendingFile[];
  onFiles(files: PendingFile[]): void;
  busy: boolean;
  onSend(): void;
  onStop(): void;
  sendOnEnter: boolean;
  placeholder: string;
  footer?: React.ReactNode;
  focusKey?: string;
}

export function Composer(props: Props) {
  const t = useT();
  const ref = useRef<HTMLTextAreaElement>(null);

  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = Math.min(el.scrollHeight, 280) + 'px';
  }, [props.value]);
  useEffect(() => ref.current?.focus(), [props.focusKey]);

  const canSend = !props.busy && props.value.trim().length > 0;

  async function pick() {
    try {
      const picked = await api.pickFiles();
      props.onFiles([...props.files, ...picked.map((f) => ({ ...f, key: newId() }))]);
    } catch {
      /* dialog closed */
    }
  }

  return (
    <div className="composer">
      {props.files.length > 0 && (
        <div className="attachments">
          {props.files.map((f) => (
            <div className="attachment-chip" key={f.key}>
              {f.preview ? <img src={f.preview} alt="" /> : <span className="file-icon"><Film size={16} /></span>}
              <div className="attachment-meta">
                <span className="attachment-name">{f.name}</span>
                <span className="attachment-size">{f.kind === 'image' ? t('Image') : t('Video')} · {formatSize(f.size)}</span>
              </div>
              <button className="chip-remove" title={t('Remove')} onClick={() => props.onFiles(props.files.filter((x) => x.key !== f.key))}>
                <X size={12} />
              </button>
            </div>
          ))}
        </div>
      )}
      <textarea
        ref={ref}
        rows={1}
        value={props.value}
        placeholder={props.placeholder}
        onChange={(e) => props.onChange(e.target.value)}
        onPaste={async (e) => {
          const files = await filesFromBrowser(e.clipboardData.files);
          if (files.length) {
            e.preventDefault();
            props.onFiles([...props.files, ...files]);
          }
        }}
        onKeyDown={(e) => {
          if (e.nativeEvent.isComposing) return;
          const submit = props.sendOnEnter ? e.key === 'Enter' && !e.shiftKey : e.key === 'Enter' && (e.metaKey || e.ctrlKey);
          if (submit) {
            e.preventDefault();
            if (canSend) props.onSend();
          }
        }}
      />
      <div className="composer-bar">
        <div className="composer-tools">
          <button className="icon-button" title={t('Attach images or video')} onClick={pick} disabled={props.busy}>
            <Paperclip size={17} />
          </button>
          {props.footer}
        </div>
        {props.busy ? (
          <button className="send-button stop" title={t('Stop')} onClick={props.onStop}>
            <Square size={13} fill="currentColor" />
          </button>
        ) : (
          <button className="send-button" title={t('Send')} disabled={!canSend} onClick={props.onSend}>
            <ArrowUp size={17} strokeWidth={2.4} />
          </button>
        )}
      </div>
    </div>
  );
}
