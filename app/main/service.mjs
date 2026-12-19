import { readFileSync, statSync } from 'node:fs';
import { basename } from 'node:path';
import { ask, decide, mediaFromBytes, mimeFor, MEDIA_LIMIT } from '../../src/agent.js';
import { fromProfile } from '../../src/config.js';
import { McpManager } from '../../src/mcp.js';
import { WebTools } from '../../src/web.js';
import { LocalTools } from '../../src/local.js';

/**
 * Everything the desktop window can ask for. Kept free of Electron imports so
 * it can be tested in plain Node against a local HTTP fixture.
 */
export class AgentService {
  constructor({ archive, store, mcp = new McpManager({ name: 'jev-duo' }), web = new WebTools(), local = new LocalTools() }) {
    this.archive = archive;
    this.store = store;
    this.mcp = mcp;
    this.web = web;
    this.local = local;
    this.running = new Map();
    // requestId:callId → resolve(allow) for tool calls waiting on the user.
    this.approvals = new Map();
  }

  settings() {
    return this.store.public();
  }

  saveSettings(next) {
    return this.store.update(next);
  }

  conversations(query) {
    return this.archive.conversations(query);
  }

  saveConversation(session, meta) {
    return this.archive.saveConversation(session, meta);
  }

  removeConversation(session) {
    this.archive.removeConversation(session);
  }

  history(session) {
    return this.archive.history(session).map((turn) => ({
      seq: turn.seq,
      prompt: turn.prompt,
      reply: turn.reply,
      backend: turn.backend,
      model: turn.model,
      attachments: turn.attachments,
      routing: turn.hasRouting ? { decision: turn.decision, trace: turn.trace } : undefined,
      tools: turn.tools,
    }));
  }

  /** A stored attachment as a data URL, for previews. */
  attachment(digest, mime) {
    const bytes = this.archive.blob(digest);
    return bytes ? 'data:' + mime + ';base64,' + Buffer.from(bytes).toString('base64') : undefined;
  }

  /** Inspect local files before they are attached, so the composer can preview them. */
  describeFiles(paths) {
    return paths.map((path) => {
      const mime = mimeFor(path);
      return { path, name: basename(path), mime, kind: mime.split('/')[0], size: statSync(path).size };
    });
  }

  #media(attachments = []) {
    let total = 0;
    return attachments.map((file) => {
      let media;
      if (file.path) media = mediaFromBytes(mimeFor(file.path), readFileSync(file.path));
      else if (file.digest) {
        const bytes = this.archive.blob(file.digest);
        if (!bytes) throw new Error('The archived attachment is no longer available');
        media = mediaFromBytes(file.mime, bytes);
      } else media = mediaFromBytes(file.mime, file.data);
      total += media.bytes.length;
      if (total > MEDIA_LIMIT) throw new Error('Attachments exceed the 32 MiB client limit');
      return media;
    });
  }

  /**
   * Send one chat turn. Progress is reported through emit(event):
   *   { type: 'route', route, model } · { type: 'delta', text } · { type: 'done', ... }
   */
  async send(request, emit = () => {}) {
    const settings = this.store.get();
    const backend = request.backend || settings.backend;
    const config = fromProfile(settings, backend);
    const assistant = settings.assistants.find((a) => a.id === request.assistantId);
    const controller = new AbortController();
    this.running.set(request.requestId, controller);
    try {
      const media = this.#media(request.attachments);
      const servers = settings.toolsEnabled !== false && request.tools !== false
        ? (settings.mcpServers ?? []).filter((s) => s.enabled !== false)
        : [];
      const toolsOn = settings.toolsEnabled !== false && request.tools !== false;
      let tools = [
        ...(toolsOn && settings.webTools?.enabled !== false ? this.web.definitions(settings.webTools ?? {}) : []),
        ...(toolsOn && settings.localTools?.enabled !== false ? this.local.definitions(settings.localTools ?? {}) : []),
      ];
      if (servers.length) {
        const found = await this.mcp.tools(servers);
        tools = [...tools, ...found.tools];
        for (const e of found.errors) emit({ type: 'notice', text: e.message });
      }
      const result = await ask(
        config,
        this.archive,
        request.session,
        request.prompt,
        media,
        request.model && request.model !== 'auto' ? request.model : undefined,
        {
          stream: settings.stream !== false,
          showReason: settings.showRouting !== false,
          system: assistant?.prompt,
          signal: controller.signal,
          replaceLast: request.replaceLast === true,
          onRoute: (route, model) => emit({ type: 'route', route, model }),
          onText: (text) => emit({ type: 'delta', text }),
          tools,
          onToolCall: (call) => emit({ type: 'tool', call }),
          callTool: async (tool, args, call) => {
            // Read the setting per call, so "Always allow" applies to the rest of this turn too.
            if (tool.confirm && this.store.get().autoApproveTools !== true) {
              emit({ type: 'tool', call: { ...call, status: 'approval' } });
              const allowed = await this.#approval(request.requestId, call.id, controller.signal);
              if (!allowed) return { text: 'The user declined this tool call.', status: 'denied' };
              emit({ type: 'tool', call: { ...call, status: 'running' } });
            }
            if (tool.serverId === 'local') return this.local.call(tool.tool, args, this.store.get().localTools, controller.signal);
            if (tool.builtin) return this.web.call(tool.tool, args, this.store.get().webTools, controller.signal);
            return this.mcp.call(tool, args, controller.signal);
          },
        },
      );
      return { ...result, backend };
    } catch (err) {
      if (controller.signal.aborted) throw new Error('Stopped. This turn was not saved.');
      throw err;
    } finally {
      this.running.delete(request.requestId);
    }
  }

  abort(requestId) {
    this.running.get(requestId)?.abort();
  }

  #approval(requestId, callId, signal) {
    const key = requestId + ':' + callId;
    return new Promise((resolve, reject) => {
      const stop = () => {
        this.approvals.delete(key);
        reject(new Error('Stopped'));
      };
      if (signal.aborted) return stop();
      signal.addEventListener('abort', stop, { once: true });
      this.approvals.set(key, (allow) => {
        signal.removeEventListener('abort', stop);
        this.approvals.delete(key);
        resolve(allow === true);
      });
    });
  }

  /**
   * Answer a pending tool-call approval from the chat. With `always`, every
   * later call runs without asking; returns the updated settings then.
   */
  approve(requestId, callId, allow, always = false) {
    const saved = allow && always ? this.store.update({ autoApproveTools: true }) : undefined;
    this.approvals.get(requestId + ':' + callId)?.(allow);
    return saved;
  }

  /** Start one saved MCP server and list its tools. */
  async testServer(id) {
    const server = (this.store.get().mcpServers ?? []).find((s) => s.id === id);
    if (!server) throw new Error('Save the server first');
    return this.mcp.test(server);
  }

  close() {
    return this.mcp.close();
  }

  /** Typed decision (choice, score, yes/no …) through the backend's System One service. */
  async decide({ backend, state, questions, attachments, session }) {
    const settings = this.store.get();
    const config = fromProfile(settings, backend || settings.backend, false);
    if (!config.decision) throw new Error('Configure a local router to choose between models automatically');
    const media = this.#media(attachments);
    const answers = await decide(config.decision, state, questions, media, config.backend);
    if (session) {
      const seq = (this.archive.history(session).at(-1)?.seq ?? 0) + 1;
      this.archive.append({
        session,
        seq,
        prompt: JSON.stringify({ state, questions }),
        reply: JSON.stringify(answers, null, 2),
        backend: config.backend,
        model: config.decision.model,
        media,
      });
    }
    return answers;
  }

  /** Check that an endpoint answers GET /models with the stored key. */
  async probe(backend) {
    const settings = this.store.get();
    const config = fromProfile(settings, backend, false);
    const target = backend === 'local'
      ? config.decision ?? Object.values(config.models)[0]
      : config.decision;
    if (!target) throw new Error('Add a router or a model first');
    const key = target.apiKey || (target.keyEnv && process.env[target.keyEnv]);
    const headers = key ? { authorization: 'Bearer ' + key } : {};
    const base = target.baseUrl.replace(/\/+$/, '');
    const started = Date.now();
    // TypeSafe only serves POST /systemone, so ask Jev one tiny yes/no question.
    const response = backend === 'typesafe'
      ? await fetch(base + '/systemone', {
          method: 'POST',
          headers: { ...headers, 'content-type': 'application/json' },
          body: JSON.stringify({
            model: target.model,
            state: 'ping',
            questions: { ping: { type: 'noul', instructions: 'The state is the word ping.' } },
          }),
          redirect: 'error',
          signal: AbortSignal.timeout(15000),
        })
      : await fetch(base + '/models', { headers, redirect: 'error', signal: AbortSignal.timeout(10000) });
    return { ok: response.ok, status: response.status, ms: Date.now() - started };
  }

  exportMarkdown(session) {
    const meta = this.archive.conversation(session);
    const lines = ['# ' + (meta?.title || session), ''];
    for (const turn of this.archive.history(session)) {
      lines.push('**You**', '', turn.prompt, '');
      if (turn.attachments.length)
        lines.push('_Attachments: ' + turn.attachments.map((a) => a.kind).join(', ') + '_', '');
      lines.push('**' + turn.model + '** · ' + turn.backend, '', turn.reply, '', '---', '');
    }
    return lines.join('\n');
  }
}
