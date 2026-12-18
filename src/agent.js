import { createHash } from 'node:crypto';
import { readFileSync, statSync } from 'node:fs';
import { extname } from 'node:path';
import { readCompletion } from './stream.js';

const mediaTypes = {
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.mp4': 'video/mp4',
  '.webm': 'video/webm',
  '.mov': 'video/quicktime',
  '.mkv': 'video/x-matroska',
};

export const MEDIA_LIMIT = 32 * 1024 * 1024;

export function mimeFor(name) {
  const mime = mediaTypes[extname(name).toLowerCase()];
  if (!mime) throw new Error('Unsupported attachment extension: ' + extname(name));
  return mime;
}

export function mediaFromBytes(mime, bytes) {
  if (!Object.values(mediaTypes).includes(mime))
    throw new Error('Unsupported attachment type: ' + mime);
  const data = Buffer.from(bytes);
  return {
    kind: mime.split('/')[0],
    mime,
    bytes: data,
    digest: createHash('sha256').update(data).digest('hex'),
  };
}

export function loadMedia(paths) {
  let total = 0;
  return paths.map((path) => {
    const mime = mimeFor(path);
    total += statSync(path).size;
    if (total > MEDIA_LIMIT)
      throw new Error('Attachments exceed the 32 MiB client limit');
    return mediaFromBytes(mime, readFileSync(path));
  });
}

async function request(service, path, body, extraHeaders = {}, signal) {
  const key = service.apiKey || (service.keyEnv && process.env[service.keyEnv]);
  if (service.keyEnv && !key)
    throw new Error('Set ' + service.keyEnv + ' for ' + service.model);
  const headers = { 'content-type': 'application/json', ...extraHeaders };
  if (key) headers.authorization = 'Bearer ' + key;
  const response = await fetch(service.baseUrl.replace(/\/+$/, '') + path, {
    method: 'POST',
    headers,
    body: JSON.stringify(body),
    redirect: 'error',
    signal: signal
      ? AbortSignal.any([signal, AbortSignal.timeout(600000)])
      : AbortSignal.timeout(120000),
  });
  if (!response.ok) {
    if (response.status === 404 && path === '/chat/completions')
      throw new Error(service.model + ' has no /chat/completions endpoint at ' + service.baseUrl + '. Models in the pool must be OpenAI-compatible chat models.');
    throw new Error(
      service.model + ' returned HTTP ' + response.status + ' on ' + path,
    );
  }
  return response;
}

export async function post(service, path, body, extraHeaders) {
  return (await request(service, path, body, extraHeaders)).json();
}

// Only textual fields may cross from a completed turn into a new request.
function plain(text) {
  return text.replace(
    /data:[^\s;,]+;base64,[a-z0-9+/=_-]+/gi,
    '[archived inline data]',
  );
}
function previousPrompt(turn) {
  const kinds = turn.attachments.map((a) => a.kind);
  return (
    plain(turn.prompt) +
    (kinds.length ? '\n[Earlier attachments: ' + kinds.join(', ') + ']' : '')
  );
}
function previousReply(turn) {
  const tools = [...new Set((turn.tools ?? []).map((c) => c.tool || c.name))];
  return (
    plain(turn.reply) +
    (tools.length ? '\n[Tools used: ' + tools.join(', ') + ']' : '')
  );
}
const size = (msg) => Buffer.byteLength(JSON.stringify(msg));

export function messagesFor(model, history, prompt, media, system) {
  if (media.some((file) => !model.inputs.includes(file.kind)))
    throw new Error('Model cannot read the current attachment');
  const current = { role: 'user', content: prompt };
  const instructions = system?.trim()
    ? { role: 'system', content: system.trim() }
    : undefined;
  let left =
    model.textBudgetBytes - size(current) - (instructions ? size(instructions) : 0);
  if (left < 0) throw new Error('Current prompt exceeds the model text budget');
  const messages = [current];
  for (const turn of [...history].reverse()) {
    const user = { role: 'user', content: previousPrompt(turn) };
    const assistant = { role: 'assistant', content: previousReply(turn) };
    left -= size(user) + size(assistant) + 2;
    if (left < 0) break;
    messages.unshift(user, assistant);
  }
  if (media.length) {
    current.content = [
      { type: 'text', text: prompt },
      ...media.map((file) => {
        const type = file.kind + '_url';
        return {
          type,
          [type]: {
            url:
              'data:' + file.mime + ';base64,' + file.bytes.toString('base64'),
          },
        };
      }),
    ];
  }
  if (instructions) messages.unshift(instructions);
  return messages;
}

export async function decide(service, state, questions, media = [], backend, signal) {
  if (service.protocol !== 'systemone')
    throw new Error('Typed decisions require the systemone protocol');
  const body = { model: service.model, state, questions };
  const headers = {};
  if (media.length && backend === 'typesafe') {
    body.assets = {};
    body.state = { context: state, images: [] };
    headers['TypeSafe-Danger-Zone-Images'] = 'true';
    for (const file of media) {
      if (
        !['image/png', 'image/jpeg'].includes(file.mime) ||
        file.bytes.length > 16 * 1024 * 1024
      )
        throw new Error(
          'Jev decisions require PNG or JPEG images up to 16 MiB',
        );
      body.assets[file.digest] = {
        type: 'image',
        format: file.mime === 'image/png' ? 'png' : 'jpg',
        data_base64: file.bytes.toString('base64'),
      };
      body.state.images.push(file.digest);
    }
    if (size(body) > 32 * 1024 * 1024)
      throw new Error('TypeSafe request exceeds 32 MiB');
  } else if (media.length) {
    if (backend !== 'vllm')
      throw new Error('The local decision adapter accepts text state only');
    for (const file of media) {
      const field = file.kind === 'image' ? 'images' : 'videos';
      (body[field] ??= []).push(
        'data:' + file.mime + ';base64,' + file.bytes.toString('base64'),
      );
    }
  }
  const result = await (
    await request(service, '/systemone', body, headers, signal)
  ).json();
  for (const id of Object.keys(questions)) {
    if (!result.answers?.[id] || result.answers[id].error)
      throw new Error('Missing or failed decision: ' + id);
  }
  return result.answers;
}

async function select(config, history, prompt, media, override, signal, wantTools = false) {
  let pool = Object.entries(config.models).filter(
    ([, m]) =>
      media.every((f) => m.inputs.includes(f.kind)) &&
      m.textBudgetBytes >= size({ role: 'user', content: prompt }),
  );
  const eligible = new Map(pool);
  if (!eligible.size)
    throw new Error('No configured model supports this input and text budget');
  if (override) {
    if (!eligible.has(override))
      throw new Error('Unknown or incompatible model: ' + override);
    return override;
  }
  // With tools on, route only among models that declare function calling,
  // as long as at least one of them can take this turn.
  if (wantTools && pool.some(([, m]) => m.tools === true))
    pool = pool.filter(([, m]) => m.tools === true);
  // The managed pool routes internally; a singleton has no Choice to ask.
  if (pool.length === 1) return pool[0][0];
  const state = JSON.stringify({
    prompt: prompt.slice(0, 6000),
    attachments: media.map((f) => f.kind),
    previous: history
      .slice(-2)
      .map((t) => [
        previousPrompt(t).slice(0, 300),
        plain(t.reply).slice(0, 500),
      ]),
  });
  const criteria = Object.fromEntries(
    pool.map(([id, m]) => [id, m.description || m.model]),
  );
  if (!config.decision)
    throw new Error('Configure a local router to choose between models automatically');
  let id;
  if (config.decision.protocol === 'systemone') {
    const answers = await decide(config.decision, state, {
      route: {
        type: 'choice',
        instructions:
          'Choose the best generation model for the current user request.',
        criteria,
      },
    }, [], config.backend, signal);
    id = answers.route.choice;
  } else {
    const result = await (await request(config.decision, '/chat/completions', {
      model: config.decision.model,
      messages: [
        {
          role: 'system',
          content:
            'Return exactly one model ID from this catalog: ' +
            JSON.stringify(criteria),
        },
        { role: 'user', content: state },
      ],
    }, {}, signal)).json();
    id = result.choices?.[0]?.message?.content?.trim();
  }
  if (!eligible.has(id))
    throw new Error(
      'Decision service returned a model outside the eligible pool',
    );
  return id;
}

/** How many tool rounds one turn may take before the model must answer. */
export const MAX_TOOL_ROUNDS = 8;

function parseArguments(text) {
  if (!text?.trim()) return {};
  try {
    const value = JSON.parse(text);
    if (value && typeof value === 'object' && !Array.isArray(value)) return value;
  } catch {}
  return undefined;
}

/**
 * Answer one turn. Options:
 * - stream / onText: stream deltas from Chat Completions SSE
 * - showReason: request System Duo routing headers (vllm backend)
 * - system: assistant instructions sent as a system message
 * - signal: AbortSignal that cancels routing and generation
 * - onRoute(id, model): called once the generation model is chosen
 * - replaceLast: regenerate (or edit) the latest turn instead of appending
 * - tools: [{ name, description, parameters, ... }] functions the model may call
 * - callTool(tool, args, call): runs one call and resolves with
 *   { text, isError?, status? } where status is 'done', 'error' or 'denied'
 * - onToolCall(call): called when a call starts and again when it ends
 */
export async function ask(
  config,
  archive,
  session,
  prompt,
  media = [],
  override,
  options = {},
) {
  if (!session?.trim() || !prompt?.trim())
    throw new Error('A session and non-empty prompt are required');
  if (plain(prompt) !== prompt)
    throw new Error('Pass inline media as a file attachment');
  let history = archive.history(session);
  let seq = (history.at(-1)?.seq ?? 0) + 1;
  if (options.replaceLast) {
    if (!history.length) throw new Error('There is no turn to regenerate');
    seq = history.at(-1).seq;
    history = history.slice(0, -1);
  }
  const { signal } = options;
  const offered = options.callTool && options.tools?.length ? options.tools : [];
  const id = await select(config, history, prompt, media, override, signal, offered.length > 0);
  const model = config.models[id];
  options.onRoute?.(id, model.model);
  const messages = messagesFor(model, history, prompt, media, options.system);
  const tools = model.tools === true ? offered : [];
  const byName = new Map(tools.map((t) => [t.name, t]));
  const debug = config.backend === 'vllm' && options.showReason === true;
  const replies = [];
  const calls = [];
  let routing;
  let poolModel;
  let completion;
  for (let round = 0; ; round++) {
    const body = { model: model.model, messages };
    if (tools.length) {
      body.tools = tools.map((t) => ({
        type: 'function',
        function: { name: t.name, description: (t.description || t.tool || t.name).slice(0, 1024), parameters: t.parameters },
      }));
      // Out of rounds: the model has to answer with what it has.
      if (round >= MAX_TOOL_ROUNDS) body.tool_choice = 'none';
    }
    if (options.stream) body.stream = true;
    const response = await request(model, '/chat/completions', body,
      debug ? { 'X-Vsr-Debug': 'true' } : {}, signal);
    if (options.stream) {
      completion = await readCompletion(response, options.onText);
    } else {
      const result = await response.json();
      const message = result.choices?.[0]?.message;
      completion = { reply: message?.content ?? '', model: result.model, toolCalls: message?.tool_calls ?? [] };
    }
    // The first response carries the router's decision for the user's prompt.
    if (round === 0) {
      poolModel = config.backend === 'vllm' && response.headers.get('x-vsr-selected-model');
      if (debug) routing = {
        decision: response.headers.get('x-vsr-selected-decision'),
        trace: response.headers.get('x-vsr-trace'),
      };
    }
    if (typeof completion.reply === 'string' && completion.reply.trim()) replies.push(completion.reply.trim());
    const requested = tools.length && round < MAX_TOOL_ROUNDS ? completion.toolCalls ?? [] : [];
    if (!requested.length) break;
    messages.push({
      role: 'assistant',
      content: completion.reply || null,
      tool_calls: requested.map((c, i) => ({ ...c, id: c.id || 'call_' + round + '_' + i, type: 'function' })),
    });
    for (const [i, raw] of requested.entries()) {
      signal?.throwIfAborted();
      const callId = raw.id || 'call_' + round + '_' + i;
      const tool = byName.get(raw.function?.name);
      const args = parseArguments(raw.function?.arguments);
      const call = {
        id: callId,
        name: raw.function?.name ?? '',
        tool: tool?.tool ?? raw.function?.name ?? '',
        server: tool?.server ?? '',
        arguments: args ?? raw.function?.arguments ?? '',
        status: 'running',
        result: '',
      };
      calls.push(call);
      let text;
      if (!tool) {
        call.status = 'error';
        text = 'Unknown tool: ' + call.name;
      } else if (!args) {
        call.status = 'error';
        text = 'The arguments were not a JSON object. Call the tool again with valid JSON.';
      } else {
        options.onToolCall?.({ ...call });
        try {
          const out = await options.callTool(tool, args, call);
          call.status = out.status ?? (out.isError ? 'error' : 'done');
          text = out.text;
        } catch (err) {
          if (signal?.aborted) throw err;
          call.status = 'error';
          text = 'Tool failed: ' + (err?.message || String(err));
        }
      }
      call.result = text;
      options.onToolCall?.({ ...call });
      messages.push({ role: 'tool', tool_call_id: callId, content: text });
    }
    // Keep each intermediate remark apart from the next round's text.
    if (completion.reply?.trim()) options.onText?.('\n\n');
  }
  const reply = replies.join('\n\n');
  if (!reply.trim())
    throw new Error('Generation service returned no text');
  const served = poolModel || (typeof completion.model === 'string' ? completion.model : model.model);
  archive.append({
    session,
    seq,
    prompt,
    reply,
    backend: config.backend,
    model: served,
    routing,
    media,
    tools: calls,
    replace: options.replaceLast === true,
  });
  return { route: id, model: served, reply, seq, routing, tools: calls };
}
