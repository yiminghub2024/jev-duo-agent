import { useEffect, useRef, useState } from 'react';
import { MessageSquarePlus, Pencil, Pin, PinOff, Scale, Search, Settings, Trash2 } from 'lucide-react';
import type { Conversation, UpdateState } from '../api';
import { UpdateNotice } from './UpdateNotice';
import { useT } from '../i18n';

type Group = { label: string; items: Conversation[] };

function groupByDate(list: Conversation[], t: (s: string) => string): Group[] {
  const startOfToday = new Date().setHours(0, 0, 0, 0);
  const day = 86_400_000;
  const groups: Group[] = [
    { label: t('Pinned'), items: [] },
    { label: t('Today'), items: [] },
    { label: t('Yesterday'), items: [] },
    { label: t('Previous 7 days'), items: [] },
    { label: t('Older'), items: [] },
  ];
  for (const c of list) {
    if (c.pinned) groups[0].items.push(c);
    else if (c.updated >= startOfToday) groups[1].items.push(c);
    else if (c.updated >= startOfToday - day) groups[2].items.push(c);
    else if (c.updated >= startOfToday - 7 * day) groups[3].items.push(c);
    else groups[4].items.push(c);
  }
  return groups.filter((g) => g.items.length);
}

interface Props {
  conversations: Conversation[];
  active: string | null;
  view: 'chat' | 'decide';
  query: string;
  onQuery(q: string): void;
  onNew(): void;
  onOpen(session: string): void;
  onDecide(): void;
  onRename(session: string, title: string): void;
  onPin(session: string, pinned: boolean): void;
  onDelete(session: string): void;
  onSettings(): void;
  searchRef: React.RefObject<HTMLInputElement | null>;
  update: UpdateState | null;
}

export function Sidebar(props: Props) {
  const t = useT();
  const [editing, setEditing] = useState<string | null>(null);
  const [confirm, setConfirm] = useState<string | null>(null);
  const editRef = useRef<HTMLInputElement>(null);
  useEffect(() => editRef.current?.select(), [editing]);
  const groups = groupByDate(props.conversations, t);

  return (
    <aside className="sidebar">
      <div className="sidebar-top drag">
        <div className="brand">
          <span className="brand-mark">J</span>
          <span className="brand-name">Jev Duo</span>
        </div>
      </div>
      <div className="sidebar-actions">
        <button className="nav-item primary" onClick={props.onNew}>
          <MessageSquarePlus size={17} />
          <span>{t('New chat')}</span>
          <kbd>{navigator.platform.includes('Mac') ? '⌘N' : 'Ctrl N'}</kbd>
        </button>
        <button className={'nav-item' + (props.view === 'decide' ? ' active' : '')} onClick={props.onDecide}>
          <Scale size={17} />
          <span>{t('Decisions')}</span>
        </button>
        <label className="search">
          <Search size={15} />
          <input
            ref={props.searchRef}
            value={props.query}
            placeholder={t('Search chats')}
            onChange={(e) => props.onQuery(e.target.value)}
            onKeyDown={(e) => e.key === 'Escape' && props.onQuery('')}
          />
        </label>
      </div>

      <nav className="conversation-list">
        {!groups.length && (
          <p className="list-empty">{props.query ? t('No matching chats') : t('Your chats will appear here')}</p>
        )}
        {groups.map((group) => (
          <section key={group.label}>
            <h3>{group.label}</h3>
            {group.items.map((c) => (
              <div
                key={c.session}
                className={'conversation' + (props.view === 'chat' && c.session === props.active ? ' active' : '')}
                onClick={() => editing !== c.session && props.onOpen(c.session)}
              >
                {editing === c.session ? (
                  <input
                    ref={editRef}
                    className="rename"
                    defaultValue={c.title}
                    onClick={(e) => e.stopPropagation()}
                    onBlur={(e) => {
                      props.onRename(c.session, e.target.value);
                      setEditing(null);
                    }}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') (e.target as HTMLInputElement).blur();
                      if (e.key === 'Escape') setEditing(null);
                    }}
                  />
                ) : (
                  <span className="conversation-title">{c.title || t('New chat')}</span>
                )}
                {confirm === c.session ? (
                  <div className="row-actions visible" onClick={(e) => e.stopPropagation()}>
                    <button className="danger-text" onClick={() => { props.onDelete(c.session); setConfirm(null); }}>
                      {t('Delete')}
                    </button>
                    <button onClick={() => setConfirm(null)}>{t('Cancel')}</button>
                  </div>
                ) : (
                  editing !== c.session && (
                    <div className="row-actions" onClick={(e) => e.stopPropagation()}>
                      <button title={c.pinned ? t('Unpin') : t('Pin')} onClick={() => props.onPin(c.session, !c.pinned)}>
                        {c.pinned ? <PinOff size={14} /> : <Pin size={14} />}
                      </button>
                      <button title={t('Rename')} onClick={() => setEditing(c.session)}>
                        <Pencil size={14} />
                      </button>
                      <button title={t('Delete')} onClick={() => setConfirm(c.session)}>
                        <Trash2 size={14} />
                      </button>
                    </div>
                  )
                )}
              </div>
            ))}
          </section>
        ))}
      </nav>

      <div className="sidebar-bottom">
        <UpdateNotice update={props.update} />
        <button className="nav-item" onClick={props.onSettings}>
          <Settings size={17} />
          <span>{t('Settings')}</span>
        </button>
      </div>
    </aside>
  );
}
