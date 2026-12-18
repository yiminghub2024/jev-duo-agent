import { app, shell } from 'electron';
import updater from 'electron-updater';

const { autoUpdater } = updater;
const HOUR = 3600_000;
const releasesUrl = 'https://github.com/yiminghub2024/jev-duo-agent/releases/latest';

/**
 * In-app updates from GitHub Releases (latest.yml, latest-mac.yml,
 * latest-linux.yml published by electron-builder).
 *
 * Windows (NSIS) and Linux (AppImage, deb) download in the background and
 * install on restart. macOS only installs updates into a signed app, so
 * unsigned macOS builds are told about the new version and get a link to
 * the release page instead.
 */
export class Updater {
  constructor(send, { enabled = true } = {}) {
    this.send = send;
    this.state = { status: 'idle', version: app.getVersion() };
    this.canInstall = process.platform !== 'darwin' || process.env.JEV_MAC_SIGNED === '1';
    this.enabled = enabled;
    autoUpdater.autoDownload = this.canInstall && enabled;
    autoUpdater.autoInstallOnAppQuit = true;
    autoUpdater.logger = process.env.JEV_UPDATE_DEBUG ? console : null;
    autoUpdater.on('checking-for-update', () => this.#set({ status: 'checking' }));
    autoUpdater.on('update-not-available', () => this.#set({ status: 'latest' }));
    autoUpdater.on('update-available', (info) =>
      this.#set({ status: this.canInstall ? 'downloading' : 'available', next: info.version, percent: 0 }));
    autoUpdater.on('download-progress', (p) => this.#set({ status: 'downloading', percent: Math.round(p.percent) }));
    autoUpdater.on('update-downloaded', (info) => this.#set({ status: 'ready', next: info.version }));
    autoUpdater.on('error', (err) => this.#set({ status: 'error', error: err?.message ?? String(err) }));
  }

  #set(patch) {
    this.state = { ...this.state, ...patch, canInstall: this.canInstall };
    this.send(this.state);
  }

  get() {
    return { ...this.state, canInstall: this.canInstall, supported: app.isPackaged };
  }

  async check() {
    if (!app.isPackaged) {
      this.#set({ status: 'dev' });
      return this.get();
    }
    try {
      await autoUpdater.checkForUpdates();
    } catch (err) {
      this.#set({ status: 'error', error: err?.message ?? String(err) });
    }
    return this.get();
  }

  install() {
    if (this.state.status === 'ready') autoUpdater.quitAndInstall();
    // Automatic updates are off: download only when the user asks.
    else if (this.state.status === 'available' && this.canInstall) {
      this.#set({ status: 'downloading', percent: 0 });
      autoUpdater.downloadUpdate().catch((err) => this.#set({ status: 'error', error: err?.message ?? String(err) }));
    } else shell.openExternal(releasesUrl);
  }

  /**
   * Turn automatic updates on or off. On: check shortly after launch and then
   * every hour, and download new versions in the background. Off: nothing
   * runs until the user checks in Settings > About.
   */
  setEnabled(enabled) {
    this.enabled = enabled;
    autoUpdater.autoDownload = this.canInstall && enabled;
    clearTimeout(this.first);
    clearInterval(this.timer);
    if (!enabled || !app.isPackaged) return;
    this.first = setTimeout(() => this.check(), process.env.JEV_UPDATE_DEBUG ? 1000 : 8000);
    this.timer = setInterval(() => this.check(), HOUR);
    this.timer.unref?.();
  }

  start() {
    this.setEnabled(this.enabled);
  }
}
