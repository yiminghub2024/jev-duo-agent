import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { api, newId, platform, type Conversation, type Settings, type UpdateState } from './api';
import { I18n, translator } from './i18n';
import { ChatView } from './components/ChatView';
import { DecisionView } from './components/DecisionView';
import { SettingsDialog } from './components/SettingsDialog';
import { Sidebar } from './components/Sidebar';
import { UpdateToast } from './components/UpdateNotice';

function useSystemDark() {
  const query = window.matchMedia('(prefers-color-scheme: dark)');
  const [dark, setDark] = useState(query.matches);
  useEffect(() => {
    const on = () => setDark(query.matches);
    query.addEventListener('change', on);
    return () => query.removeEventListener('change', on);
  }, []);
  return dark;
}

export function App() {
  const [settings, setSettings] = useState<Settings | null>(null);
  const [conversations, setConversations] = useState<Conversation[]>([]);
  const [active, setActive] = useState<string>(() => newId());
  const [view, setView] = useState<'chat' | 'decide'>('chat');
  const [query, setQuery] = useState('');
  const [settingsTab, setSettingsTab] = useState<string | null>(null);
  const [update, setUpdate] = useState<UpdateState | null>(null);
  const searchRef = useRef<HTMLInputElement>(null);
  const systemDark = useSystemDark();

  const refresh = useCallback(() => {
    api.conversations(query).then(setConversations).catch(() => {});
  }, [query]);

  useEffect(() => {
    api.settings().then(setSettings);
    api.update().then(setUpdate).catch(() => {});
    return api.onUpdate(setUpdate);
  }, []);
  useEffect(() => {
    const timer = setTimeout(refresh, 120);
    return () => clearTimeout(timer);
  }, [refresh]);

  const t = useMemo(() => translator(settings?.language ?? 'en'), [settings?.language]);
  const dark = settings?.theme === 'dark' || (settings?.theme !== 'light' && systemDark);

  useEffect(() => {
    document.documentElement.dataset.theme = dark ? 'dark' : 'light';
    document.documentElement.dataset.platform = platform;
    document.documentElement.lang = settings?.language ?? 'en';
  }, [dark, settings?.language]);

  const newChat = useCallback(() => {
    setView('chat');
    setActive(newId());
  }, []);

  useEffect(() => {
    const keys = (e: KeyboardEvent) => {
      const mod = e.metaKey || e.ctrlKey;
      if (!mod) return;
      if (e.key.toLowerCase() === 'n') { e.preventDefault(); newChat(); }
      if (e.key.toLowerCase() === 'k') { e.preventDefault(); searchRef.current?.focus(); }
      if (e.key === ',') { e.preventDefault(); setSettingsTab('general'); }
    };
    window.addEventListener('keydown', keys);
    return () => window.removeEventListener('keydown', keys);
  }, [newChat]);

  if (!settings) return <div className="boot" />;
  const conversation = conversations.find((c) => c.session === active);

  return (
    <I18n.Provider value={t}>
      <div className="app">
        <Sidebar
          conversations={conversations}
          active={active}
          view={view}
          query={query}
          onQuery={setQuery}
          onNew={newChat}
          onOpen={(s) => { setView('chat'); setActive(s); }}
          onDecide={() => setView('decide')}
          onRename={async (s, title) => { await api.saveConversation(s, { title }); refresh(); }}
          onPin={async (s, pinned) => { await api.saveConversation(s, { pinned }); refresh(); }}
          onDelete={async (s) => {
            await api.removeConversation(s);
            if (s === active) newChat();
            refresh();
          }}
          onSettings={() => setSettingsTab('general')}
          searchRef={searchRef}
          update={update}
        />
        {view === 'chat' ? (
          <ChatView
            key={active}
            session={active}
            conversation={conversation}
            settings={settings}
            onChanged={refresh}
            onOpenSettings={(tab) => setSettingsTab(tab ?? 'general')}
            onSettings={setSettings}
          />
        ) : (
          <DecisionView settings={settings} />
        )}
        <UpdateToast update={update} />
        {settingsTab && (
          <SettingsDialog
            settings={settings}
            initialTab={settingsTab}
            update={update}
            onClose={() => setSettingsTab(null)}
            onSaved={(s) => { setSettings(s); setSettingsTab(null); }}
          />
        )}
      </div>
    </I18n.Provider>
  );
}
