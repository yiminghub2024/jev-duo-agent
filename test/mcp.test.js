import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Archive } from '../src/archive.js';
import { McpManager, resultText, validateServer } from '../src/mcp.js';
import { AgentService } from '../app/main/service.mjs';
import { SettingsStore, defaults } from '../app/main/store.mjs';
import { startFixture } from './fixture-server.mjs';

const fixtureMcp = fileURLToPath(new URL('./fixture-mcp.mjs', import.meta.url));
const mathServer = (extra = {}) => ({
  id: 'math', name: 'Math', transport: 'stdio', command: process.execPath, args: [fixtureMcp],
  env: { FIXTURE_TOKEN: 'mcp-secret' }, enabled: true, confirm: false, ...extra,
});
const fakeSafe = {
  isEncryptionAvailable: () => true,
  encryptString: (s) => Buffer.from([...Buffer.from(s)].map((b) => b ^ 0x5a)),
  decryptString: (b) => Buffer.from([...b].map((x) => x ^ 0x5a)).toString(),
};

async function setup(t, { servers = [mathServer()], models, fixtureOptions } = {}) {
  const fixture = await startFixture(fixtureOptions);
  const dir = mkdtempSync(join(tmpdir(), 'jev-mcp-'));
  const archive = new Archive(join(dir, 'data'));
  const store = new SettingsStore(join(dir, 'settings.json'), fakeSafe);
  store.update({
    ...defaults(),
    stream: true,
    providers: {
      vllm: { baseUrl: fixture.baseUrl, apiKey: 'k' },
      typesafe: { baseUrl: fixture.baseUrl, apiKey: 'k' },
      local: { baseUrl: '', model: '', protocol: 'systemone', apiKey: '' },
    },
    models: models ?? [
      { id: 'plain', baseUrl: fixture.baseUrl, model: 'plain', description: 'chat', inputs: ['text'], textBudgetBytes: 8000, apiKey: '' },
      { id: 'agent', baseUrl: fixture.baseUrl, model: 'agent', description: 'tools', inputs: ['text'], textBudgetBytes: 8000, apiKey: '', tools: true },
    ],
    mcpServers: servers,

    webTools: { enabled: false },
    localTools: { enabled: false },
  });
  const mcp = new McpManager({ connectTimeout: 10000 });
  const service = new AgentService({ archive, store, mcp });
  t.after(async () => {
    await service.close();
    archive.close();
    await fixture.close();
    rmSync(dir, { recursive: true, force: true });
  });
  return { fixture, service, store, mcp };
}

test('server entries are validated', () => {
  assert.throws(() => validateServer({ id: 'bad id', transport: 'stdio', command: 'x' }), /ID/);
  assert.throws(() => validateServer({ id: 'a', transport: 'stdio' }), /command/);
  assert.throws(() => validateServer({ id: 'a', transport: 'http', url: 'file:///etc' }), /HTTP/);
  assert.throws(() => validateServer({ id: 'a', transport: 'ws', url: 'http://x' }), /transport/);
  assert.ok(validateServer({ id: 'a', transport: 'http', url: 'https://mcp.example.com/mcp', headers: { authorization: 'Bearer x' } }));
});

test('tool results are flattened to text and capped', () => {
  assert.equal(resultText({ content: [{ type: 'text', text: 'a' }, { type: 'image', mimeType: 'image/png', data: '' }] }), 'a\n[image image/png omitted]');
  assert.equal(resultText({ content: [], structuredContent: { ok: 1 } }), '{"ok":1}');
  assert.match(resultText({ content: [{ type: 'text', text: 'x'.repeat(100) }] }, 10), /^x{10}\n\[output truncated/);
});

test('a stdio MCP server lists tools and runs them; a broken one is reported, not fatal', async (t) => {
  const mcp = new McpManager({ connectTimeout: 10000 });
  t.after(() => mcp.close());
  assert.deepEqual((await mcp.test(mathServer())).map((x) => x.name), ['add', 'fail']);
  const { tools, errors } = await mcp.tools([
    mathServer(),
    { id: 'broken', name: 'Broken', transport: 'stdio', command: process.execPath, args: ['-e', 'process.exit(3)'] },
    { id: 'off', name: 'Off', transport: 'stdio', command: 'nope', enabled: false },
  ]);
  assert.deepEqual(tools.map((x) => x.name), ['math__add', 'math__fail']);
  assert.equal(errors.length, 1);
  assert.match(errors[0].message, /^Broken: /);
  assert.deepEqual(await mcp.call(tools[0], { a: 1, b: 41 }), { text: '42', isError: false });
  assert.equal((await mcp.call(tools[1], {})).isError, true);
});

test('chat turn calls an MCP tool, prefers a function-calling model and stores the call', async (t) => {
  const { fixture, service } = await setup(t);
  const events = [];
  const result = await service.send({ requestId: 'r', session: 's', prompt: 'What is 2+3?', backend: 'local', model: 'auto' }, (e) => events.push(e));
  // Two pool models and no router: only the one that declares tools is eligible.
  const chats = fixture.calls.filter((c) => c.path.endsWith('/chat/completions'));
  assert.equal(chats.length, 2);
  assert.ok(chats.every((c) => c.body.model === 'agent'));
  assert.equal(chats[0].body.tools[0].function.name, 'math__add');
  assert.deepEqual(chats[1].body.messages.at(-2).tool_calls[0].function, { name: 'math__add', arguments: '{"a":2,"b":3}' });
  assert.deepEqual(chats[1].body.messages.at(-1), { role: 'tool', tool_call_id: 'call_1', content: '5' });
  assert.equal(result.reply, 'Tool said: 5');
  const toolEvents = events.filter((e) => e.type === 'tool').map((e) => e.call.status);
  assert.deepEqual(toolEvents, ['running', 'done']);
  const [turn] = service.history('s');
  assert.equal(turn.tools[0].tool, 'add');
  assert.equal(turn.tools[0].server, 'Math');
  assert.equal(turn.tools[0].result, '5');
  // The next turn sends a text note about the tool use, not the raw call.
  await service.send({ requestId: 'r2', session: 's', prompt: 'thanks', backend: 'local', model: 'agent', tools: false });
  const last = fixture.calls.at(-1).body;
  assert.equal(last.tools, undefined);
  assert.equal(last.messages[1].content, 'Tool said: 5\n[Tools used: add]');
});

test('a model without function calling gets no tools', async (t) => {
  const { fixture, service } = await setup(t);
  await service.send({ requestId: 'r', session: 's', prompt: 'hi', backend: 'local', model: 'plain' });
  assert.equal(fixture.calls.at(-1).body.tools, undefined);
});

test('tool calls wait for approval and a denial reaches the model', async (t) => {
  const { fixture, service } = await setup(t, { servers: [mathServer({ confirm: true })] });
  const events = [];
  const result = await service.send({ requestId: 'r', session: 's', prompt: 'add', backend: 'local', model: 'agent' }, (e) => {
    events.push(e);
    if (e.type === 'tool' && e.call.status === 'approval') setTimeout(() => service.approve('r', e.call.id, false), 5);
  });
  assert.equal(result.reply, 'Tool said: The user declined this tool call.');
  assert.equal(service.history('s')[0].tools[0].status, 'denied');
  assert.ok(fixture.calls.length >= 2);
});

test('stopping while a call waits for approval cancels the turn', async (t) => {
  const { service } = await setup(t, { servers: [mathServer({ confirm: true })] });
  await assert.rejects(
    service.send({ requestId: 'r', session: 's', prompt: 'add', backend: 'local', model: 'agent' }, (e) => {
      if (e.type === 'tool' && e.call.status === 'approval') service.abort('r');
    }),
    /Stopped/,
  );
  assert.equal(service.history('s').length, 0);
});

test('MCP secrets are encrypted at rest and masked for the window', async (t) => {
  const { store } = await setup(t, { servers: [mathServer({ transport: 'http', url: 'https://mcp.example.com/mcp', headers: { authorization: 'Bearer tok' } })] });
  const pub = store.public().mcpServers[0];
  assert.equal(pub.env.FIXTURE_TOKEN, '••••••••');
  assert.equal(pub.headers.authorization, '••••••••');
  store.update({ ...store.public(), mcpServers: [{ ...pub, previousId: 'math', id: 'math2' }] });
  assert.equal(store.get().mcpServers[0].headers.authorization, 'Bearer tok');
  assert.equal(store.get().mcpServers[0].env.FIXTURE_TOKEN, 'mcp-secret');
  const raw = (await import('node:fs')).readFileSync(store.file, 'utf8');
  assert.ok(!raw.includes('Bearer tok') && !raw.includes('mcp-secret'));
});

test('"Always allow" saves the setting and later calls run without asking', async (t) => {
  const { service, store } = await setup(t, { servers: [mathServer({ confirm: true })] });
  const asked = [];
  const first = await service.send({ requestId: 'r', session: 's', prompt: 'add', backend: 'local', model: 'agent' }, (e) => {
    if (e.type === 'tool' && e.call.status === 'approval') {
      asked.push(e.call.id);
      setTimeout(() => assert.equal(service.approve('r', e.call.id, true, true).autoApproveTools, true), 5);
    }
  });
  assert.equal(first.reply, 'Tool said: 5');
  assert.equal(store.get().autoApproveTools, true);
  const statuses = [];
  const second = await service.send({ requestId: 'r2', session: 's', prompt: 'again', backend: 'local', model: 'agent' }, (e) => {
    if (e.type === 'tool') statuses.push(e.call.status);
  });
  assert.equal(second.reply, 'Tool said: 5');
  assert.deepEqual(statuses, ['running', 'done']);
  assert.equal(asked.length, 1);
});

test('System Duo sends MCP tools to vllm-sr/auto', async (t) => {
  const { fixture, service } = await setup(t);
  const result = await service.send({ requestId: 'r', session: 's', prompt: 'add', backend: 'vllm' });
  const chats = fixture.calls.filter((c) => c.path.endsWith('/chat/completions'));
  assert.equal(chats[0].body.model, 'vllm-sr/auto');
  assert.equal(chats[0].body.tools[0].function.name, 'math__add');
  assert.equal(result.reply, 'Tool said: 5');
});
