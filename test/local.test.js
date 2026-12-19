import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Archive } from '../src/archive.js';
import { LocalTools, globToRegExp } from '../src/local.js';
import { WebTools } from '../src/web.js';
import { AgentService } from '../app/main/service.mjs';
import { SettingsStore, defaults } from '../app/main/store.mjs';
import { startFixture } from './fixture-server.mjs';

function workspace(t) {
  const dir = mkdtempSync(join(tmpdir(), 'jev-local-'));
  const root = join(dir, 'work');
  mkdirSync(join(root, 'src', 'deep'), { recursive: true });
  mkdirSync(join(root, 'node_modules', 'x'), { recursive: true });
  writeFileSync(join(root, 'notes.md'), 'line one\nline two\nTODO: ship it\n');
  writeFileSync(join(root, 'src', 'app.ts'), 'export const a = 1;\n// TODO refactor\n');
  writeFileSync(join(root, 'src', 'deep', 'util.tsx'), 'export {}\n');
  writeFileSync(join(root, 'node_modules', 'x', 'index.js'), '// TODO not me\n');
  writeFileSync(join(root, 'image.bin'), Buffer.from([0, 1, 2, 3]));
  writeFileSync(join(dir, 'secret.txt'), 'outside');
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return { dir, root, settings: { folder: root, commands: true } };
}

test('globs', () => {
  assert.ok(globToRegExp('**/*.md').test('notes.md'));
  assert.ok(globToRegExp('**/*.md').test('a/b/c.md'));
  assert.ok(globToRegExp('src/**/*.{ts,tsx}').test('src/deep/util.tsx'));
  assert.ok(!globToRegExp('*.ts').test('src/app.ts'));
});

test('read, list, find and search stay in the working folder and skip noise', async (t) => {
  const { root, dir, settings } = workspace(t);
  const local = new LocalTools();
  const read = (await local.call('read_file', { path: 'notes.md', offset: 2, limit: 1 }, settings)).text;
  assert.equal(read, '2\tline two\n[lines 2-2 of 4; pass offset to read more]');
  assert.match((await local.call('read_file', { path: 'image.bin' }, settings)).text, /binary file/);
  assert.equal((await local.call('list_directory', {}, settings)).text, 'Working folder:\nimage.bin\nnode_modules/\nnotes.md\nsrc/');
  assert.equal((await local.call('find_files', { pattern: '**/*.{ts,tsx}' }, settings)).text, 'src/app.ts\nsrc/deep/util.tsx');
  assert.equal((await local.call('find_files', { pattern: '*.tsx' }, settings)).text, 'src/deep/util.tsx');
  assert.equal((await local.call('search_files', { query: 'todo', ignore_case: true }, settings)).text, 'notes.md:3: TODO: ship it\nsrc/app.ts:2: // TODO refactor');
  await assert.rejects(local.call('read_file', { path: '../secret.txt' }, settings), /outside the working folder/);
  await assert.rejects(local.call('read_file', { path: join(dir, 'secret.txt') }, settings), /outside the working folder/);
  // Windows only allows symlinks with Developer Mode or admin rights.
  let linked = true;
  try { symlinkSync(join(dir, 'secret.txt'), join(root, 'link.txt')); } catch { linked = false; }
  if (linked) {
    await assert.rejects(local.call('read_file', { path: 'link.txt' }, settings), /outside the working folder/);
    await assert.rejects(local.call('write_file', { path: 'link.txt', content: 'x' }, settings), /outside the working folder/);
  }
});

test('write and edit files', async (t) => {
  const { root, settings } = workspace(t);
  const local = new LocalTools();
  assert.match((await local.call('write_file', { path: 'out/new.txt', content: 'a\nb\na\n' }, settings)).text, /^Created out\/new\.txt/);
  await assert.rejects(local.call('edit_file', { path: 'out/new.txt', old_text: 'a', new_text: 'z' }, settings), /appears 2 times/);
  await assert.rejects(local.call('edit_file', { path: 'out/new.txt', old_text: 'q', new_text: 'z' }, settings), /not found/);
  assert.match((await local.call('edit_file', { path: 'out/new.txt', old_text: 'b', new_text: '$&b' }, settings)).text, /line 2/);
  await local.call('edit_file', { path: 'out/new.txt', old_text: 'a', new_text: 'z', replace_all: true }, settings);
  assert.equal(readFileSync(join(root, 'out', 'new.txt'), 'utf8'), 'z\n$&b\nz\n');
});

test('run_command reports output and exit code, times out and can be turned off', async (t) => {
  const { settings } = workspace(t);
  const local = new LocalTools();
  const ok = await local.call('run_command', { command: 'echo hi && echo err 1>&2', cwd: 'src' }, settings);
  assert.match(ok.text, /^\$ echo hi && echo err 1>&2\n\(exit code 0, [\d.]+ s\)\nhi\s+err$/);
  assert.equal(ok.isError, false);
  const bad = await local.call('run_command', { command: 'exit 3' }, settings);
  assert.match(bad.text, /exit code 3/);
  assert.equal(bad.isError, true);
  if (process.platform !== 'win32') {
    const slow = await local.call('run_command', { command: 'sleep 5', timeout_seconds: 1 }, settings);
    assert.match(slow.text, /timed out after 1 s/);
  }
  await assert.rejects(local.call('run_command', { command: 'ls', cwd: '..' }, settings), /outside/);
  assert.ok(!new LocalTools().definitions({ commands: false }).some((d) => d.name === 'run_command'));
  await assert.rejects(local.call('run_command', { command: 'ls' }, { ...settings, commands: false }), /turned off/);
});

test('reading runs freely while writing waits for approval, unless Always allow is on', async (t) => {
  const { root, settings } = workspace(t);
  const fixture = await startFixture({ toolArgs: { path: 'notes.md', content: 'hello' } });
  const dir = mkdtempSync(join(tmpdir(), 'jev-local-app-'));
  const archive = new Archive(join(dir, 'data'));
  const store = new SettingsStore(join(dir, 'settings.json'));
  t.after(async () => { archive.close(); await fixture.close(); rmSync(dir, { recursive: true, force: true }); });
  // The fixture model calls the first tool it is offered.
  const only = (name) => ({ definitions: (s) => new LocalTools().definitions(s).filter((d) => d.name === name), call: (...a) => new LocalTools().call(...a) });
  const setup = (name, extra = {}) => {
    store.update({ ...defaults(), ...extra, webTools: { enabled: false }, localTools: settings, providers: { ...defaults().providers, vllm: { baseUrl: fixture.baseUrl, apiKey: 'k' } } });
    return new AgentService({ archive, store, web: new WebTools(), local: only(name) });
  };
  const statuses = [];
  const reader = setup('read_file');
  const r = await reader.send({ requestId: 'r1', session: 's1', prompt: 'read', backend: 'vllm' }, (e) => e.type === 'tool' && statuses.push(e.call.status));
  assert.deepEqual(statuses, ['running', 'done']);
  assert.match(r.reply, /Tool said: 1\tline one/);
  const writer = setup('write_file');
  statuses.length = 0;
  await writer.send({ requestId: 'r2', session: 's2', prompt: 'write', backend: 'vllm' }, (e) => {
    if (e.type !== 'tool') return;
    statuses.push(e.call.status);
    if (e.call.status === 'approval') setTimeout(() => writer.approve('r2', e.call.id, true), 5);
  });
  assert.deepEqual(statuses, ['running', 'approval', 'running', 'done']);
  assert.equal(readFileSync(join(root, 'notes.md'), 'utf8'), 'hello');
  const trusted = setup('write_file', { autoApproveTools: true });
  statuses.length = 0;
  await trusted.send({ requestId: 'r3', session: 's3', prompt: 'write', backend: 'vllm' }, (e) => e.type === 'tool' && statuses.push(e.call.status));
  assert.deepEqual(statuses, ['running', 'done']);
});
