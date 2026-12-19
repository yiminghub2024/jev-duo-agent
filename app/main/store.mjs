import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';

/** Default settings for a first launch. English UI, hosted System Duo. */
export const defaults = () => ({
  language: 'en',
  theme: 'system',
  backend: 'vllm',
  stream: true,
  showRouting: true,
  sendOnEnter: true,
  // Check for a new release every hour and download it in the background.
  autoUpdate: true,
  providers: {
    vllm: { baseUrl: 'https://app.vllm-sr.ai/v1', apiKey: '' },
    typesafe: { baseUrl: 'https://api.typesafe.ai/v1', apiKey: '' },
    local: { baseUrl: '', model: '', protocol: 'systemone', apiKey: '' },
  },
  models: [],
  // MCP servers whose tools the model may call. Each entry:
  // { id, name, transport: 'stdio' | 'http', command, args, env, url, headers, enabled, confirm }
  toolsEnabled: true,
  // Run every tool call without asking, like the "always allow" mode of other agents.
  autoApproveTools: false,
  // Built-in web_search and fetch_page. `auto` search needs no key.
  webTools: { enabled: true, provider: 'auto', apiKey: '', baseUrl: '', confirm: false },
  // Built-in file tools and run_command, limited to one working folder
  // (empty: the home folder). Writing and commands ask first.
  localTools: { enabled: true, folder: '', commands: true, confirmWrites: true },
  mcpServers: [],
  assistants: [
    {
      id: 'default',
      name: 'General assistant',
      icon: '✦',
      prompt: '',
    },
  ],
});

const mapValues = (object, fn) =>
  Object.fromEntries(Object.entries(object ?? {}).map(([k, v]) => [k, fn(v)]));

const merge = (base, saved) => ({
  ...base,
  ...saved,
  providers: Object.fromEntries(
    Object.entries(base.providers).map(([k, v]) => [k, { ...v, ...saved?.providers?.[k] }]),
  ),
  models: Array.isArray(saved?.models) ? saved.models : base.models,
  mcpServers: Array.isArray(saved?.mcpServers) ? saved.mcpServers : base.mcpServers,
  webTools: { ...base.webTools, ...saved?.webTools },
  localTools: { ...base.localTools, ...saved?.localTools },
  assistants: Array.isArray(saved?.assistants) && saved.assistants.length
    ? saved.assistants
    : base.assistants,
});

/**
 * Settings live in the app's user-data folder. API keys are encrypted with the
 * operating system's credential store (Keychain, DPAPI or libsecret) through
 * Electron safeStorage, and never reach the renderer in clear text.
 */
export class SettingsStore {
  constructor(file, safeStorage) {
    this.file = file;
    this.safe = safeStorage;
    this.value = defaults();
    if (existsSync(file)) {
      try {
        this.value = merge(defaults(), this.#decrypt(JSON.parse(readFileSync(file, 'utf8'))));
      } catch {
        this.value = defaults();
      }
    }
  }

  #seal(key) {
    if (!key) return '';
    if (this.safe?.isEncryptionAvailable())
      return 'enc:' + this.safe.encryptString(key).toString('base64');
    return 'plain:' + key;
  }

  #open(sealed) {
    if (!sealed) return '';
    if (sealed.startsWith('enc:'))
      return this.safe.decryptString(Buffer.from(sealed.slice(4), 'base64'));
    if (sealed.startsWith('plain:')) return sealed.slice(6);
    return '';
  }

  #mapKeys(value, fn) {
    return {
      ...value,
      providers: Object.fromEntries(
        Object.entries(value.providers ?? {}).map(([k, p]) => [k, { ...p, apiKey: fn(p.apiKey) }]),
      ),
      models: (value.models ?? []).map((m) => ({ ...m, apiKey: fn(m.apiKey) })),
      webTools: value.webTools && { ...value.webTools, apiKey: fn(value.webTools.apiKey) },
      // Environment values and HTTP headers of MCP servers often hold tokens.
      mcpServers: (value.mcpServers ?? []).map((s) => ({
        ...s,
        env: mapValues(s.env, fn),
        headers: mapValues(s.headers, fn),
      })),
    };
  }

  #decrypt(raw) {
    return this.#mapKeys(raw, (k) => this.#open(k));
  }

  /** Full settings including keys, for the main process only. */
  get() {
    return this.value;
  }

  /** Settings for the renderer: keys replaced by a "set" marker. */
  public() {
    return this.#mapKeys(this.value, (k) => (k ? '••••••••' : ''));
  }

  /**
   * Apply a renderer update. A key equal to the marker keeps the stored key,
   * an empty string clears it and any other value replaces it.
   */
  update(next) {
    const keep = (incoming, current) => (incoming === '••••••••' ? current : incoming ?? '');
    const providers = Object.fromEntries(
      Object.entries({ ...this.value.providers, ...next.providers }).map(([k, p]) => [
        k,
        { ...p, apiKey: keep(p.apiKey, this.value.providers[k]?.apiKey) },
      ]),
    );
    const models = (next.models ?? this.value.models).map((m) => ({
      ...m,
      apiKey: keep(m.apiKey, this.value.models.find((o) => o.id === (m.previousId ?? m.id))?.apiKey),
      previousId: undefined,
    }));
    const mcpServers = (next.mcpServers ?? this.value.mcpServers).map((server) => {
      const old = this.value.mcpServers.find((o) => o.id === (server.previousId ?? server.id));
      const keepAll = (field) => Object.fromEntries(
        Object.entries(server[field] ?? {}).map(([k, v]) => [k, keep(v, old?.[field]?.[k])]),
      );
      return { ...server, env: keepAll('env'), headers: keepAll('headers'), previousId: undefined };
    });
    const webTools = next.webTools
      ? { ...next.webTools, apiKey: keep(next.webTools.apiKey, this.value.webTools?.apiKey) }
      : this.value.webTools;
    this.value = merge(defaults(), { ...this.value, ...next, providers, models, mcpServers, webTools });
    mkdirSync(dirname(this.file), { recursive: true, mode: 0o700 });
    const tmp = this.file + '.tmp';
    writeFileSync(tmp, JSON.stringify(this.#mapKeys(this.value, (k) => this.#seal(k)), null, 2), {
      mode: 0o600,
    });
    renameSync(tmp, this.file);
    return this.public();
  }
}
