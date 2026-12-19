import { app, BrowserWindow, dialog, ipcMain, nativeTheme, net, safeStorage, shell } from 'electron';
import { writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Archive } from '../../src/archive.js';
import { McpManager } from '../../src/mcp.js';
import { WebTools } from '../../src/web.js';
import { AgentService } from './service.mjs';
import { SettingsStore } from './store.mjs';
import { Updater } from './updater.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const devServer = process.env.JEV_DEV_SERVER;

app.setName('Jev Duo');
if (process.env.JEV_USER_DATA) app.setPath('userData', process.env.JEV_USER_DATA);

let service;
let window;

function createWindow() {
  const settings = service.settings();
  nativeTheme.themeSource = settings.theme;
  window = new BrowserWindow({
    width: 1280,
    height: 840,
    minWidth: 760,
    minHeight: 520,
    show: false,
    title: 'Jev Duo',
    backgroundColor: nativeTheme.shouldUseDarkColors ? '#17171a' : '#ffffff',
    titleBarStyle: process.platform === 'darwin' ? 'hiddenInset' : 'default',
    trafficLightPosition: { x: 16, y: 18 },
    autoHideMenuBar: true,
    webPreferences: {
      preload: join(here, '../preload/preload.cjs'),
      contextIsolation: true,
      sandbox: true,
      nodeIntegration: false,
      spellcheck: false,
    },
  });
  window.once('ready-to-show', () => window.show());
  // Links in answers open in the user's browser, never inside the app.
  window.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:\/\//.test(url)) shell.openExternal(url);
    return { action: 'deny' };
  });
  window.webContents.on('will-navigate', (event, url) => {
    if (url !== window.webContents.getURL()) event.preventDefault();
  });
  if (devServer) window.loadURL(devServer);
  else window.loadFile(join(here, '../../dist/renderer/index.html'));
}

// Every call answers { ok, value } or { ok: false, error } so the renderer
// gets the core's message instead of Electron's wrapped exception text.
function handle(channel, fn) {
  ipcMain.handle(channel, async (event, ...args) => {
    try {
      return { ok: true, value: await fn(event, ...args) };
    } catch (err) {
      return { ok: false, error: err?.message || String(err) };
    }
  });
}

app.whenReady().then(() => {
  const archive = new Archive(process.env.JEV_DATA_DIR || join(homedir(), '.jev-duo'));
  const store = new SettingsStore(join(app.getPath('userData'), 'settings.json'), safeStorage);
  service = new AgentService({ archive, store, mcp: new McpManager({ name: 'jev-duo', version: app.getVersion() }),
    // Chromium's network stack, so web tools follow the system proxy.
    web: new WebTools({ fetch: (url, init) => net.fetch(url, init) }),
  });
  const updater = new Updater((state) => {
    for (const w of BrowserWindow.getAllWindows()) w.webContents.send('update:status', state);
  }, { enabled: store.get().autoUpdate !== false });

  handle('settings:get', () => service.settings());
  handle('settings:save', (_e, next) => {
    const saved = service.saveSettings(next);
    nativeTheme.themeSource = saved.theme;
    if ((saved.autoUpdate !== false) !== updater.enabled) updater.setEnabled(saved.autoUpdate !== false);
    return saved;
  });
  handle('conversations:list', (_e, query) => service.conversations(query));
  handle('conversations:save', (_e, session, meta) => service.saveConversation(session, meta));
  handle('conversations:remove', (_e, session) => service.removeConversation(session));
  handle('conversations:history', (_e, session) => service.history(session));
  handle('conversations:export', async (_e, session, title) => {
    const { canceled, filePath } = await dialog.showSaveDialog(window, {
      defaultPath: (title || 'conversation').replace(/[\\/:*?"<>|]/g, '_') + '.md',
      filters: [{ name: 'Markdown', extensions: ['md'] }],
    });
    if (canceled || !filePath) return false;
    writeFileSync(filePath, service.exportMarkdown(session));
    return true;
  });
  handle('attachments:get', (_e, digest, mime) => service.attachment(digest, mime));
  handle('attachments:describe', (_e, paths) => service.describeFiles(paths));
  handle('attachments:pick', async () => {
    const { canceled, filePaths } = await dialog.showOpenDialog(window, {
      properties: ['openFile', 'multiSelections'],
      filters: [{ name: 'Images and video', extensions: ['png', 'jpg', 'jpeg', 'webp', 'mp4', 'webm', 'mov', 'mkv'] }],
    });
    return canceled ? [] : service.describeFiles(filePaths);
  });
  handle('chat:send', (event, request) =>
    service.send(request, (data) => {
      if (!event.sender.isDestroyed())
        event.sender.send('chat:event', { requestId: request.requestId, ...data });
    }),
  );
  handle('chat:abort', (_e, requestId) => service.abort(requestId));
  handle('chat:approve', (_e, requestId, callId, allow, always) => service.approve(requestId, callId, allow, always));
  handle('mcp:test', (_e, id) => service.testServer(id));
  handle('dialog:folder', async (_e, current) => {
    const { canceled, filePaths } = await dialog.showOpenDialog(window, {
      defaultPath: current || homedir(),
      properties: ['openDirectory', 'createDirectory'],
    });
    return canceled ? undefined : filePaths[0];
  });
  handle('decide:run', (_e, request) => service.decide(request));
  handle('backend:probe', (_e, backend) => service.probe(backend));
  handle('app:info', () => ({
    version: app.getVersion(),
    platform: process.platform,
    dataDir: process.env.JEV_DATA_DIR || join(homedir(), '.jev-duo'),
    home: homedir(),
  }));
  handle('update:get', () => updater.get());
  handle('update:check', () => updater.check());
  handle('update:install', () => updater.install());
  handle('app:open', (_e, url) => {
    if (/^https:\/\//.test(url)) shell.openExternal(url);
  });

  createWindow();
  updater.start();
  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
  app.on('will-quit', () => {
    service.close();
    archive.close();
  });
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});
