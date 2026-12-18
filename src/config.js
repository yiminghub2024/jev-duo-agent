import { readFileSync } from 'node:fs';

const duo = { baseUrl: 'https://app.vllm-sr.ai/v1', keyEnv: 'VLLM_SR_API_KEY' };
export const presets = {
  vllm: { ...duo, model: 'vllm-sr/d3-flash', protocol: 'systemone' },
  typesafe: {
    baseUrl: 'https://api.typesafe.ai/v1',
    keyEnv: 'TYPESAFE_API_KEY',
    model: 'jev-latest',
    protocol: 'systemone',
  },
};
const duoModels = {
  auto: {
    ...duo,
    model: 'vllm-sr/auto',
    description: 'System Two routed chat',
    inputs: ['text', 'image'],
    textBudgetBytes: 64000,
    // The router forwards `tools` to the model it selects.
    tools: true,
  },
};

function endpoint(value, label) {
  if (!value?.model || typeof value.model !== 'string')
    throw new Error(label + ' requires a model ID');
  const url = new URL(value.baseUrl);
  if (
    !['http:', 'https:'].includes(url.protocol) ||
    url.username ||
    url.password ||
    url.search ||
    url.hash
  )
    throw new Error(
      label +
        ' requires an HTTP(S) base URL without credentials, query or fragment',
    );
  if (
    value.keyEnv !== undefined &&
    !/^[A-Za-z_][A-Za-z0-9_]*$/.test(value.keyEnv)
  )
    throw new Error(label + ' requires an environment variable name in keyEnv');
}

export function settings(backend, path, needsModels = true) {
  const config = path
    ? JSON.parse(readFileSync(path, 'utf8').replace(/^\uFEFF/, ''))
    : {};
  if (!['local', 'vllm', 'typesafe'].includes(backend))
    throw new Error('Choose vllm, typesafe or local');
  const decision =
    backend === 'local' ? config.localDecision : presets[backend];
  const models = backend === 'vllm' ? duoModels : (config.models ?? {});
  return validateConfig({ backend, decision, models }, needsModels);
}

export function validateConfig({ backend, decision, models }, needsModels = true) {
  // The desktop client may run a local pool without a router: then every
  // turn needs a single eligible model or an explicit model choice.
  if (decision !== null || backend !== 'local') {
    endpoint(decision, 'Decision service');
    if (!['systemone', 'chat'].includes(decision.protocol))
      throw new Error('Decision protocol must be systemone or chat');
  }
  if (needsModels && !Object.keys(models).length)
    throw new Error(
      'Configure generation endpoints with --config examples/models.json',
    );
  for (const [id, model] of Object.entries(models)) {
    endpoint(model, id);
    // System One models (TypeSafe Jev) only serve POST /systemone and cannot
    // be used as generation models in the pool.
    if (isSystemOne(model))
      throw new Error(id + ' points to TypeSafe Jev, which only answers typed questions on /systemone and cannot write replies. Remove it from the model pool and add an OpenAI-compatible chat model instead.');
    if (
      !Array.isArray(model.inputs) ||
      !model.inputs.includes('text') ||
      model.inputs.some((k) => !['text', 'image', 'video'].includes(k))
    )
      throw new Error(id + ' requires valid inputs including text');
    if (
      !Number.isSafeInteger(model.textBudgetBytes) ||
      model.textBudgetBytes < 512
    )
      throw new Error(id + ' requires textBudgetBytes >= 512');
    if (model.tools !== undefined && typeof model.tools !== 'boolean')
      throw new Error(id + ' tools must be true or false');
  }
  return { backend, decision, models };
}

export const isSystemOne = (model) =>
  /(^|\.)typesafe\.ai$/i.test(safeHost(model.baseUrl)) || /^jev-/i.test(model.model ?? '');
function safeHost(url) {
  try { return new URL(url).hostname; } catch { return ''; }
}

export const BACKENDS = ['vllm', 'typesafe', 'local'];

/**
 * Build a validated request config from the desktop client's profile.
 * Keys are passed in memory (apiKey) instead of environment variables.
 *
 * profile.providers.vllm     { baseUrl?, apiKey? }   hosted or self-hosted semantic router
 * profile.providers.typesafe { baseUrl?, apiKey? }
 * profile.providers.local    { baseUrl, model, protocol, apiKey? }
 * profile.models             [{ id, baseUrl, model, description, inputs, textBudgetBytes, tools?, apiKey?, enabled? }]
 */
export function fromProfile(profile, backend, needsModels = true) {
  if (!BACKENDS.includes(backend)) throw new Error('Choose vllm, typesafe or local');
  const provider = profile.providers?.[backend] ?? {};
  const withKey = (service, key) => {
    const { keyEnv, ...rest } = service;
    return key ? { ...rest, apiKey: key } : { ...rest, ...(keyEnv && { keyEnv }) };
  };
  let decision;
  let models;
  if (backend === 'local') {
    decision = provider.baseUrl?.trim()
      ? withKey({ protocol: 'systemone', ...provider }, provider.apiKey)
      : null;
  } else {
    const base = provider.baseUrl?.trim() || presets[backend].baseUrl;
    decision = withKey({ ...presets[backend], baseUrl: base }, provider.apiKey);
  }
  if (backend === 'vllm') {
    const base = provider.baseUrl?.trim() || duo.baseUrl;
    models = { auto: withKey({ ...duoModels.auto, baseUrl: base }, provider.apiKey) };
  } else {
    models = Object.fromEntries(
      (profile.models ?? [])
        .filter((m) => m.enabled !== false)
        .map(({ id, enabled, apiKey, ...m }) => [id, withKey(m, apiKey)]),
    );
    // TypeSafe Jev is a System One model: it answers typed questions and
    // never generates text, so chat needs the user's own models to route to.
    if (needsModels && !Object.keys(models).length)
      throw new Error(backend === 'typesafe'
        ? 'TypeSafe Jev only answers typed questions and does not write replies. Add chat models in Settings > Model pool for Jev to choose from, or use Decisions.'
        : 'Add at least one model in Settings > Model pool.');
  }
  return validateConfig({ backend, decision, models }, needsModels);
}
