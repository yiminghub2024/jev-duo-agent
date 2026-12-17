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
    const assistant = { role: 'assistant', content: plain(turn.reply) };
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

async function select(config, history, prompt, media, override, signal) {
  const pool = Object.entries(config.models).filter(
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

/**
 * Answer one turn. Options:
 * - stream / onText: stream deltas from Chat Completions SSE
 * - showReason: request System Duo routing headers (vllm backend)
 * - system: assistant instructions sent as a system message
 * - signal: AbortSignal that cancels routing and generation
 * - onRoute(id, model): called once the generation model is chosen
 * - replaceLast: regenerate (or edit) the latest turn instead of appending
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
  const id = await select(config, history, prompt, media, override, signal);
  const model = config.models[id];
  options.onRoute?.(id, model.model);
  const messages = messagesFor(model, history, prompt, media, options.system);
  const debug = config.backend === 'vllm' && options.showReason === true;
  const body = { model: model.model, messages };
  if (options.stream) body.stream = true;
  const response = await request(model, '/chat/completions', body,
    debug ? { 'X-Vsr-Debug': 'true' } : {}, signal);
  let completion;
  if (options.stream) {
    completion = await readCompletion(response, options.onText);
  } else {
    const result = await response.json();
    completion = { reply: result.choices?.[0]?.message?.content, model: result.model };
  }
  const { reply } = completion;
  if (typeof reply !== 'string' || !reply.trim())
    throw new Error('Generation service returned no text');
  const poolModel = config.backend === 'vllm' && response.headers.get('x-vsr-selected-model');
  const served = poolModel || (typeof completion.model === 'string' ? completion.model : model.model);
  const routing = debug ? {
    decision: response.headers.get('x-vsr-selected-decision'),
    trace: response.headers.get('x-vsr-trace'),
  } : undefined;
  archive.append({
    session,
    seq,
    prompt,
    reply,
    backend: config.backend,
    model: served,
    routing,
    media,
    replace: options.replaceLast === true,
  });
  return { route: id, model: served, reply, seq, routing };
}
