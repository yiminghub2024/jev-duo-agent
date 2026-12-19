import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Archive } from '../src/archive.js';
import { fromProfile } from '../src/config.js';
import { AgentService } from '../app/main/service.mjs';
import { SettingsStore, defaults } from '../app/main/store.mjs';
import { sampleReply, startFixture } from './fixture-server.mjs';

// Reversible stand-in for Electron safeStorage.
const fakeSafe = {
  isEncryptionAvailable: () => true,
  encryptString: (s) => Buffer.from([...Buffer.from(s)].map((b) => b ^ 0x5a)),
  decryptString: (b) => Buffer.from([...b].map((x) => x ^ 0x5a)).toString(),
};

async function setup(t, options) {
  const fixture = await startFixture(options);
  const dir = mkdtempSync(join(tmpdir(), 'jev-app-'));
  const archive = new Archive(join(dir, 'data'));
  const store = new SettingsStore(join(dir, 'settings.json'), fakeSafe);
  store.update({
    ...defaults(),
    providers: {
      vllm: { baseUrl: fixture.baseUrl, apiKey: 'sr-secret' },
      typesafe: { baseUrl: fixture.baseUrl, apiKey: 'ts-secret' },
      local: { baseUrl: '', model: '', protocol: 'systemone', apiKey: '' },
    },
    models: [
      { id: 'writer', baseUrl: fixture.baseUrl, model: 'text', description: 'write', inputs: ['text'], textBudgetBytes: 8000, apiKey: '' },
      { id: 'vision', baseUrl: fixture.baseUrl, model: 'eyes', description: 'look', inputs: ['text', 'image'], textBudgetBytes: 8000, apiKey: 'm-secret' },
    ],
    assistants: [{ id: 'tr', name: 'Translator', icon: '文', prompt: 'Translate to English.' }],

    webTools: { enabled: false },
    localTools: { enabled: false },
  });
  const service = new AgentService({ archive, store });
  t.after(async () => {
    archive.close();
    await fixture.close();
    rmSync(dir, { recursive: true, force: true });
  });
  return { fixture, service, archive, store, dir };
}

test('System Duo turn streams, records routing headers and names the conversation', async (t) => {
  const { fixture, service } = await setup(t);
  const events = [];
  const result = await service.send(
    { requestId: 'r1', session: 's1', prompt: 'Which month peaked?', backend: 'vllm', assistantId: 'tr' },
    (e) => events.push(e),
  );
  assert.equal(result.model, 'qwen3-32b');
  assert.equal(result.reply, sampleReply);
  assert.equal(events[0].type, 'route');
  assert.equal(events.filter((e) => e.type === 'delta').map((e) => e.text).join(''), sampleReply);
  const call = fixture.calls.at(-1);
  assert.equal(call.headers.authorization, 'Bearer sr-secret');
  assert.equal(call.headers['x-vsr-debug'], 'true');
  assert.equal(call.body.model, 'vllm-sr/auto');
  assert.deepEqual(call.body.messages[0], { role: 'system', content: 'Translate to English.' });
  const [turn] = service.history('s1');
  assert.equal(turn.routing.decision, 'business_analysis');
  assert.match(turn.routing.trace, /model=qwen3-32b/);
  assert.equal(service.conversations()[0].title, 'Which month peaked?');
});

test('regenerate swaps the last turn and an image follow-up never resends bytes', async (t) => {
  const { fixture, service } = await setup(t);
  const png = Buffer.from('89504e47-not-really', 'utf8');
  await service.send({
    requestId: 'a', session: 's', prompt: 'look', backend: 'typesafe',
    attachments: [{ mime: 'image/png', data: png }],
  });
  // Only one model can read images, so Jev is not asked to choose.
  assert.ok(!fixture.calls.some((c) => c.path.endsWith('/systemone')));
  assert.equal(fixture.calls.at(-1).body.model, 'eyes');
  const [first] = service.history('s');
  assert.equal(first.attachments[0].mime, 'image/png');

  await service.send({
    requestId: 'b', session: 's', prompt: 'look again', backend: 'typesafe', model: 'vision', replaceLast: true,
    attachments: [{ digest: first.attachments[0].digest, mime: 'image/png' }],
  });
  const turns = service.history('s');
  assert.equal(turns.length, 1);
  assert.equal(turns[0].prompt, 'look again');
  assert.equal(fixture.calls.at(-1).headers.authorization, 'Bearer m-secret');

  const follow = await service.send({ requestId: 'c', session: 's', prompt: 'and in one word?', backend: 'typesafe' });
  // Text-only follow-up: both models qualify and Jev picks one.
  assert.equal(fixture.calls.at(-2).path, '/v1/systemone');
  assert.equal(fixture.calls.at(-2).headers.authorization, 'Bearer ts-secret');
  assert.equal(follow.route, 'writer');
  const body = JSON.stringify(fixture.calls.at(-1).body);
  assert.ok(!body.includes(png.toString('base64')));
  assert.ok(body.includes('[Earlier attachments: image]'));
});

test('stopping a stream leaves no turn behind', async (t) => {
  const { service } = await setup(t, { delay: 30 });
  const running = service.send(
    { requestId: 'x', session: 'stop', prompt: 'long answer', backend: 'vllm' },
    (e) => e.type === 'delta' && service.abort('x'),
  );
  await assert.rejects(running, /Stopped/);
  assert.deepEqual(service.history('stop'), []);
});

test('conversations can be renamed, pinned, searched and removed with their attachments', async (t) => {
  const { service, archive } = await setup(t);
  await service.send({ requestId: '1', session: 'a', prompt: 'alpha question', backend: 'vllm', attachments: [{ mime: 'image/png', data: Buffer.from('a') }] });
  await service.send({ requestId: '2', session: 'b', prompt: 'beta question', backend: 'vllm' });
  service.saveConversation('a', { title: 'Renamed', pinned: true });
  assert.deepEqual(service.conversations().map((c) => c.title), ['Renamed', 'beta question']);
  assert.deepEqual(service.conversations('beta').map((c) => c.session), ['b']);
  assert.deepEqual(service.conversations('March').length, 2); // matches reply text
  const digest = service.history('a')[0].attachments[0].digest;
  assert.ok(archive.blob(digest));
  service.removeConversation('a');
  assert.equal(archive.blob(digest), undefined);
  assert.match(service.exportMarkdown('b'), /^# beta question/);
});

test('keys are sealed on disk, masked for the window and kept when unchanged', async (t) => {
  const { store, dir } = await setup(t);
  const raw = readFileSync(join(dir, 'settings.json'), 'utf8');
  assert.ok(!raw.includes('sr-secret'));
  assert.equal(store.public().providers.vllm.apiKey, '••••••••');
  const next = store.public();
  next.models[1] = { ...next.models[1], id: 'eyes', previousId: 'vision' };
  store.update(next);
  const reopened = new SettingsStore(join(dir, 'settings.json'), fakeSafe);
  assert.equal(reopened.get().providers.vllm.apiKey, 'sr-secret');
  assert.equal(reopened.get().models[1].apiKey, 'm-secret');
  assert.equal(reopened.get().models[1].previousId, undefined);
});

test('a local pool without a router needs a single model or an explicit choice', async (t) => {
  const { service } = await setup(t);
  await assert.rejects(
    service.send({ requestId: 'l', session: 'l', prompt: 'hi', backend: 'local' }),
    /Configure a local router/,
  );
  const ok = await service.send({ requestId: 'm', session: 'l', prompt: 'hi', backend: 'local', model: 'writer' });
  assert.equal(ok.route, 'writer');
  const config = fromProfile(service.store.get(), 'local');
  assert.equal(config.decision, null);
});

test('typed decisions go to System One and can be archived', async (t) => {
  const { fixture, service } = await setup(t);
  const answers = await service.decide({
    backend: 'typesafe',
    state: 'Monitor arrived cracked',
    questions: { team: { type: 'choice', instructions: 'Who?', criteria: { returns: 'r', billing: 'b' } } },
    session: 'd',
  });
  assert.equal(answers.team.choice, 'returns');
  assert.equal(fixture.calls.at(-1).body.model, 'jev-latest');
  assert.equal(service.history('d')[0].model, 'jev-latest');
});

test('TypeSafe without a model pool explains itself and its connection test uses System One', async (t) => {
  const { fixture, service, store } = await setup(t);
  store.update({ ...store.public(), models: [] });
  await assert.rejects(
    service.send({ requestId: 't', session: 't', prompt: 'hi', backend: 'typesafe' }),
    /only answers typed questions/,
  );
  const probe = await service.probe('typesafe');
  assert.equal(probe.ok, true);
  const call = fixture.calls.at(-1);
  assert.equal(call.path, '/v1/systemone');
  assert.equal(call.body.model, 'jev-latest');
  assert.equal(call.headers.authorization, 'Bearer ts-secret');
});

test('a TypeSafe Jev entry in the model pool is rejected before any request', async (t) => {
  const { fixture, service, store } = await setup(t);
  const pub = store.public();
  store.update({ ...pub, models: [{ id: 'jev', baseUrl: 'https://api.typesafe.ai/v1', model: 'jev-latest', description: '', inputs: ['text'], textBudgetBytes: 8000, apiKey: '' }] });
  const before = fixture.calls.length;
  await assert.rejects(
    service.send({ requestId: 'j', session: 'j', prompt: 'hi', backend: 'typesafe' }),
    /points to TypeSafe Jev/,
  );
  assert.equal(fixture.calls.length, before);
});
