import { Download, RefreshCw } from 'lucide-react';
import { api, type UpdateState } from '../api';
import { useT } from '../i18n';

/** Sidebar notice once a new version is ready (or, on macOS, available). */
export function UpdateNotice({ update }: { update: UpdateState | null }) {
  const t = useT();
  if (!update?.next || !['ready', 'available'].includes(update.status)) return null;
  const ready = update.status === 'ready';
  return (
    <button className="update-notice" onClick={() => api.installUpdate()}>
      {ready ? <RefreshCw size={15} /> : <Download size={15} />}
      <span>
        <strong>{t('Version {v} is available', { v: update.next })}</strong>
        <em>{ready ? t('Restart to update') : t('Download from GitHub')}</em>
      </span>
    </button>
  );
}

export function updateText(update: UpdateState | null, t: (s: string, v?: Record<string, string | number>) => string) {
  switch (update?.status) {
    case 'dev': return t('Updates are checked in installed builds only.');
    case 'checking': return t('Checking for updates…');
    case 'latest': return t('You are on the latest version.');
    case 'downloading': return t('Downloading version {v}… {p}%', { v: update.next ?? '', p: update.percent ?? 0 });
    case 'ready': return t('Version {v} is ready. Restart to update.', { v: update.next ?? '' });
    case 'available': return t('Version {v} is available. This macOS build is unsigned, so download it from GitHub.', { v: update.next ?? '' });
    case 'error': return t('Could not check for updates: {e}', { e: update.error ?? '' });
    default: return '';
  }
}
