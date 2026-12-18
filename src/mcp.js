import { delimiter } from 'node:path';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport, getDefaultEnvironment } from '@modelcontextprotocol/sdk/client/stdio.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { SSEClientTransport } from '@modelcontextprotocol/sdk/client/sse.js';

/** Largest tool result passed back to the model, in bytes. */
export const TOOL_RESULT_LIMIT = 16000;

/**
 * Check one MCP server entry from the settings.
 *
 * { id, name, transport: 'stdio', command, args: string[], env: {} }
 * { id, name, transport: 'http', url, headers: {} }
 */
export function validateServer(server) {
  const label = 'MCP server ' + (server?.name || server?.id || '');
  if (!server?.id || !/^[A-Za-z0-9_-]{1,32}$/.test(server.id))
    throw new Error(label + ' needs an ID of up to 32 letters, digits, _ or -');
  if (server.transport === 'stdio') {
    if (!server.command?.trim()) throw new Error(label + ' needs a command');
    if (server.args !== undefined && (!Array.isArray(server.args) || server.args.some((a) => typeof a !== 'string')))
      throw new Error(label + ' arguments must be strings');
  } else if (server.transport === 'http') {
    const url = new URL(server.url);
    if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password)
      throw new Error(label + ' needs an HTTP(S) URL without credentials');
  } else throw new Error(label + ' transport must be stdio or http');
  for (const field of ['env', 'headers'])
    if (server[field] !== undefined && (typeof server[field] !== 'object' || Array.isArray(server[field])
      || Object.values(server[field]).some((v) => typeof v !== 'string')))
      throw new Error(label + ' ' + field + ' must map names to strings');
  return server;
}

/**
 * Desktop apps started from the Dock or Start menu get a short PATH, which
 * hides npx, uvx and docker. Add the usual install locations.
 */
function launchPath(current = '') {
  const extra = process.platform === 'win32' ? [] : [
    '/opt/homebrew/bin', '/usr/local/bin', '/usr/bin', '/bin',
    ...(process.env.HOME ? [process.env.HOME + '/.local/bin', process.env.HOME + '/.cargo/bin'] : []),
  ];
  const parts = current.split(delimiter).filter(Boolean);
  for (const dir of extra) if (!parts.includes(dir)) parts.push(dir);
  return parts.join(delimiter);
}

// Network settings a server needs to reach the internet behind a proxy or a
// corporate CA. The SDK's default environment leaves them out.
const PASS_THROUGH = /^(https?_proxy|all_proxy|no_proxy|node_extra_ca_certs|ssl_cert_file|ssl_cert_dir|requests_ca_bundle|npm_config_.+|uv_.+|pip_.+)$/i;
function networkEnv() {
  return Object.fromEntries(Object.entries(process.env).filter(([k, v]) => v !== undefined && PASS_THROUGH.test(k)));
}

const fingerprint = (s) => JSON.stringify([s.transport, s.command, s.args, s.env, s.url, s.headers]);

/** OpenAI function names allow [A-Za-z0-9_-]{1,64}. */
function functionName(serverId, toolName, taken) {
  const base = (serverId + '__' + toolName).replace(/[^A-Za-z0-9_-]/g, '_').slice(0, 64);
  let name = base;
  for (let i = 2; taken.has(name); i++) name = base.slice(0, 60) + '_' + i;
  taken.add(name);
  return name;
}

/** Flatten an MCP tool result into text the model can read. */
export function resultText(result, limit = TOOL_RESULT_LIMIT) {
  const parts = [];
  for (const item of result?.content ?? []) {
    if (item.type === 'text') parts.push(item.text);
    else if (item.type === 'resource') parts.push(item.resource?.text ?? '[resource ' + item.resource?.uri + ']');
    else if (item.type === 'resource_link') parts.push('[resource ' + item.uri + ']');
    else parts.push('[' + item.type + (item.mimeType ? ' ' + item.mimeType : '') + ' omitted]');
  }
  if (!parts.length && result?.structuredContent !== undefined)
    parts.push(JSON.stringify(result.structuredContent));
  let text = parts.join('\n') || '(no output)';
  if (Buffer.byteLength(text) > limit) {
    const cut = Buffer.from(text).subarray(0, limit).toString().replace(/\uFFFD$/, '');
    text = cut + '\n[output truncated at ' + limit + ' bytes]';
  }
  return text;
}

/**
 * Keeps one connection per configured MCP server and exposes their tools as
 * OpenAI-style functions. Connections open on first use and are reused
 * across turns until the server's settings change or the app quits.
 */
export class McpManager {
  constructor({ name = 'jev-duo', version = '0.0.0', connectTimeout = 30000, callTimeout = 120000 } = {}) {
    this.info = { name, version };
    this.connectTimeout = connectTimeout;
    this.callTimeout = callTimeout;
    this.connections = new Map();
  }

  async #connect(server) {
    validateServer(server);
    const known = this.connections.get(server.id);
    if (known && known.fingerprint === fingerprint(server)) return known.ready;
    if (known) this.#drop(server.id);
    const entry = { fingerprint: fingerprint(server), stderr: '' };
    entry.ready = (async () => {
      const client = new Client(this.info, { capabilities: {} });
      entry.client = client;
      client.onclose = () => {
        if (this.connections.get(server.id) === entry) this.connections.delete(server.id);
      };
      const options = { timeout: this.connectTimeout };
      if (server.transport === 'stdio') {
        const env = { ...getDefaultEnvironment(), ...networkEnv(), ...server.env };
        env.PATH = launchPath(env.PATH ?? process.env.PATH);
        const transport = new StdioClientTransport({
          command: server.command.trim(),
          args: server.args ?? [],
          env,
          stderr: 'pipe',
        });
        transport.stderr?.on('data', (chunk) => { entry.stderr = (entry.stderr + chunk).slice(-2000); });
        await client.connect(transport, options);
      } else {
        const url = new URL(server.url);
        const requestInit = { headers: server.headers ?? {} };
        try {
          await client.connect(new StreamableHTTPClientTransport(url, { requestInit }), options);
        } catch (err) {
          // Servers built before Streamable HTTP only speak the older SSE transport.
          if (!/\b(404|405)\b/.test(String(err?.message))) throw err;
          await client.connect(new SSEClientTransport(url, { requestInit }), options);
        }
      }
      const tools = [];
      let cursor;
      do {
        const page = await client.listTools(cursor ? { cursor } : {}, options);
        tools.push(...page.tools);
        cursor = page.nextCursor;
      } while (cursor);
      entry.tools = tools;
      return entry;
    })().catch((err) => {
      this.#drop(server.id);
      const detail = entry.stderr.trim().split('\n').at(-1);
      throw new Error(server.name + ': ' + (err?.message || String(err)) + (detail ? ' (' + detail + ')' : ''));
    });
    this.connections.set(server.id, entry);
    return entry.ready;
  }

  #drop(id) {
    const entry = this.connections.get(id);
    this.connections.delete(id);
    entry?.client?.close().catch(() => {});
  }

  /** Connect to a single server and list its tools, for the settings page. */
  async test(server) {
    this.#drop(server.id);
    const entry = await this.#connect(server);
    return entry.tools.map((t) => ({ name: t.name, description: t.description ?? '' }));
  }

  /**
   * Tools from every enabled server. A server that fails to start is
   * reported in `errors` and left out, so one broken server never blocks chat.
   */
  async tools(servers) {
    const enabled = servers.filter((s) => s.enabled !== false);
    for (const id of this.connections.keys())
      if (!enabled.some((s) => s.id === id)) this.#drop(id);
    const settled = await Promise.allSettled(enabled.map((s) => this.#connect(s)));
    const taken = new Set();
    const tools = [];
    const errors = [];
    settled.forEach((outcome, i) => {
      const server = enabled[i];
      if (outcome.status === 'rejected') return errors.push({ server: server.name, message: outcome.reason.message });
      for (const tool of outcome.value.tools) {
        tools.push({
          name: functionName(server.id, tool.name, taken),
          tool: tool.name,
          serverId: server.id,
          server: server.name,
          confirm: server.confirm !== false,
          description: tool.description ?? '',
          parameters: tool.inputSchema ?? { type: 'object', properties: {} },
        });
      }
    });
    return { tools, errors };
  }

  /** Run one tool. Resolves with the model-facing text and whether it failed. */
  async call(tool, args, signal) {
    const entry = await this.connections.get(tool.serverId)?.ready;
    if (!entry) throw new Error(tool.server + ' is not connected');
    const result = await entry.client.callTool(
      { name: tool.tool, arguments: args },
      undefined,
      { signal, timeout: this.callTimeout, resetTimeoutOnProgress: true },
    );
    return { text: resultText(result), isError: result.isError === true };
  }

  async close() {
    const entries = [...this.connections.values()];
    this.connections.clear();
    await Promise.allSettled(entries.map((e) => e.client?.close()));
  }
}

