import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdir, readdir, readFile, realpath, stat, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { delimiter, dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { TOOL_RESULT_LIMIT } from './mcp.js';

/**
 * Built-in local tools, the set most open-source agents ship (Cline, Goose,
 * OpenHands, Gemini CLI, Claude Code): read, write and edit files, list,
 * find and search them, and run a shell command. Every path must stay inside
 * the working folder. Reading runs freely; writing and commands ask first
 * unless the user chose Always allow.
 */

const READ_LIMIT = 4 * 1024 * 1024;
const SKIP_DIRS = new Set(['.git', 'node_modules', '.venv', 'venv', '__pycache__', '.next', 'dist', 'build', '.cache', '.idea', '.vscode', 'Library', '.Trash', 'AppData']);
const MAX_ENTRIES = 1000;
const MAX_MATCHES = 200;

function cap(text, limit = TOOL_RESULT_LIMIT, note = 'output') {
  if (Buffer.byteLength(text) <= limit) return text;
  return Buffer.from(text).subarray(0, limit).toString().replace(/\uFFFD$/, '') + '\n[' + note + ' truncated at ' + limit + ' bytes]';
}

/** `*` and `?` within a name, `**` across folders, `{a,b}` alternatives. */
export function globToRegExp(glob) {
  let re = '';
  for (let i = 0; i < glob.length; i++) {
    const c = glob[i];
    if (c === '*' && glob[i + 1] === '*') {
      re += glob[i + 2] === '/' ? '(?:.*/)?' : '.*';
      i += glob[i + 2] === '/' ? 2 : 1;
    } else if (c === '*') re += '[^/]*';
    else if (c === '?') re += '[^/]';
    else if (c === '{') {
      const end = glob.indexOf('}', i);
      if (end < 0) { re += '\\{'; continue; }
      re += '(?:' + glob.slice(i + 1, end).split(',').map((p) => p.replace(/[.+^${}()|[\]\\*?]/g, '\\$&')).join('|') + ')';
      i = end;
    } else re += c.replace(/[.+^${}()|[\]\\]/g, '\\$&');
  }
  return new RegExp('^' + re + '$', process.platform === 'win32' || process.platform === 'darwin' ? 'i' : '');
}

const isBinary = (buf) => buf.subarray(0, 8000).includes(0);

export class LocalTools {
  /** root: the working folder; defaults to the home folder. */
  definitions(settings = {}) {
    const folder = this.root(settings);
    const base = { server: 'Local', serverId: 'local', builtin: true };
    const ask = settings.confirmWrites !== false;
    const where = ' Paths are relative to the working folder ' + folder + ' and must stay inside it.';
    const tools = [
      {
        name: 'read_file', confirm: false,
        description: 'Read a text file with line numbers. For long files, pass offset and limit (in lines).' + where,
        parameters: { type: 'object', properties: {
          path: { type: 'string' },
          offset: { type: 'integer', minimum: 1, description: 'First line to read, from 1' },
          limit: { type: 'integer', minimum: 1, description: 'Number of lines, default 400' },
        }, required: ['path'] },
      },
      {
        name: 'write_file', confirm: ask,
        description: 'Create a file or replace its whole content. Missing folders are created. Prefer edit_file for small changes.' + where,
        parameters: { type: 'object', properties: { path: { type: 'string' }, content: { type: 'string' } }, required: ['path', 'content'] },
      },
      {
        name: 'edit_file', confirm: ask,
        description: 'Replace exact text in a file. old_text must match exactly once (including whitespace) unless replace_all is true. Read the file first.' + where,
        parameters: { type: 'object', properties: {
          path: { type: 'string' },
          old_text: { type: 'string' },
          new_text: { type: 'string' },
          replace_all: { type: 'boolean' },
        }, required: ['path', 'old_text', 'new_text'] },
      },
      {
        name: 'list_directory', confirm: false,
        description: 'List files and folders. With recursive, walks subfolders (skipping .git, node_modules and similar).' + where,
        parameters: { type: 'object', properties: { path: { type: 'string', description: 'Default: the working folder' }, recursive: { type: 'boolean' } } },
      },
      {
        name: 'find_files', confirm: false,
        description: 'Find files by glob pattern, e.g. "**/*.md" or "src/**/*.{ts,tsx}".' + where,
        parameters: { type: 'object', properties: { pattern: { type: 'string' }, path: { type: 'string', description: 'Folder to search, default the working folder' } }, required: ['pattern'] },
      },
      {
        name: 'search_files', confirm: false,
        description: 'Search file contents with a regular expression and return matching lines with file and line number.' + where,
        parameters: { type: 'object', properties: {
          query: { type: 'string', description: 'JavaScript regular expression' },
          path: { type: 'string', description: 'Folder to search, default the working folder' },
          glob: { type: 'string', description: 'Only files matching this glob, e.g. "**/*.py"' },
          ignore_case: { type: 'boolean' },
        }, required: ['query'] },
      },
    ];
    if (settings.commands !== false)
      tools.push({
        name: 'run_command', confirm: ask,
        description: 'Run a shell command (' + (process.platform === 'win32' ? 'cmd.exe' : '/bin/sh') + ') in the working folder or a subfolder and return its output and exit code. Use it for scripts, builds, git and other command-line tools. Do not start programs that never exit.' + where,
        parameters: { type: 'object', properties: {
          command: { type: 'string' },
          cwd: { type: 'string', description: 'Subfolder to run in, default the working folder' },
          timeout_seconds: { type: 'integer', minimum: 1, maximum: 600, description: 'Default 120' },
        }, required: ['command'] },
      });
    return tools.map((t) => ({ ...base, ...t, tool: t.name }));
  }

  root(settings = {}) {
    return resolve(settings.folder?.trim() || homedir());
  }

  /** Resolve a path inside the working folder, following symlinks. */
  async #path(settings, path = '.', { mustExist = true } = {}) {
    if (typeof path !== 'string') throw new Error('path must be a string');
    const root = await realpath(this.root(settings)).catch(() => {
      throw new Error('The working folder ' + this.root(settings) + ' does not exist. Change it in Settings > Tools.');
    });
    const expanded = path.replace(/^~(?=$|[\\/])/, homedir());
    const target = isAbsolute(expanded) ? resolve(expanded) : resolve(root, expanded);
    // Check the deepest part that exists, so a symlink cannot lead outside.
    let existing = target;
    while (!existsSync(existing) && dirname(existing) !== existing) existing = dirname(existing);
    const real = join(await realpath(existing), relative(existing, target));
    const rel = relative(root, real);
    if (rel.startsWith('..') || isAbsolute(rel))
      throw new Error(path + ' is outside the working folder ' + root);
    if (mustExist && !existsSync(real)) throw new Error('Not found: ' + path);
    // Forward slashes in everything the model sees, on Windows too.
    return { abs: real, rel: rel ? rel.split(sep).join('/') : '.', root };
  }

  async call(name, args, settings = {}, signal) {
    switch (name) {
      case 'read_file': return { text: await this.#read(settings, args) };
      case 'write_file': return { text: await this.#write(settings, args) };
      case 'edit_file': return { text: await this.#edit(settings, args) };
      case 'list_directory': return { text: await this.#list(settings, args) };
      case 'find_files': return { text: await this.#find(settings, args) };
      case 'search_files': return { text: await this.#search(settings, args) };
      case 'run_command':
        if (settings.commands === false) throw new Error('Commands are turned off in Settings > Tools');
        return this.#run(settings, args, signal);
      default: throw new Error('Unknown tool: ' + name);
    }
  }

  async #read(settings, { path, offset = 1, limit = 400 }) {
    const { abs, rel } = await this.#path(settings, path);
    const info = await stat(abs);
    if (info.isDirectory()) throw new Error(rel + ' is a folder; use list_directory');
    if (info.size > READ_LIMIT) throw new Error(rel + ' is ' + Math.round(info.size / 1048576) + ' MB, too large to read');
    const buf = await readFile(abs);
    if (isBinary(buf)) return rel + ' is a binary file (' + info.size + ' bytes) and cannot be shown as text.';
    const lines = buf.toString('utf8').split(/\r?\n/);
    const start = Math.max(1, Number(offset) || 1);
    const count = Math.max(1, Number(limit) || 400);
    const slice = lines.slice(start - 1, start - 1 + count);
    const width = String(start + slice.length).length;
    const body = slice.map((l, i) => String(start + i).padStart(width) + '\t' + l).join('\n');
    const more = start - 1 + slice.length < lines.length
      ? '\n[lines ' + start + '-' + (start - 1 + slice.length) + ' of ' + lines.length + '; pass offset to read more]'
      : '';
    return cap(body + more, TOOL_RESULT_LIMIT, 'file');
  }

  async #write(settings, { path, content }) {
    if (typeof content !== 'string') throw new Error('content must be a string');
    const { abs, rel } = await this.#path(settings, path, { mustExist: false });
    if (existsSync(abs) && (await stat(abs)).isDirectory()) throw new Error(rel + ' is a folder');
    const existed = existsSync(abs);
    await mkdir(dirname(abs), { recursive: true });
    await writeFile(abs, content);
    return (existed ? 'Replaced ' : 'Created ') + rel + ' (' + Buffer.byteLength(content) + ' bytes, ' + content.split('\n').length + ' lines).';
  }

  async #edit(settings, { path, old_text: oldText, new_text: newText, replace_all: all = false }) {
    if (typeof oldText !== 'string' || !oldText) throw new Error('old_text must be a non-empty string');
    if (typeof newText !== 'string') throw new Error('new_text must be a string');
    const { abs, rel } = await this.#path(settings, path);
    const text = await readFile(abs, 'utf8');
    const count = text.split(oldText).length - 1;
    if (!count) throw new Error('old_text was not found in ' + rel + '. Read the file and copy the text exactly.');
    if (count > 1 && !all) throw new Error('old_text appears ' + count + ' times in ' + rel + '. Add surrounding lines to make it unique, or set replace_all.');
    const next = all ? text.split(oldText).join(newText) : text.replace(oldText, () => newText);
    await writeFile(abs, next);
    const line = text.slice(0, text.indexOf(oldText)).split('\n').length;
    return 'Edited ' + rel + ': replaced ' + (all ? count + ' occurrences' : '1 occurrence') + ' starting at line ' + line + '.';
  }

  async *#walk(dir, root, depth = 0) {
    let entries;
    try { entries = await readdir(dir, { withFileTypes: true }); } catch { return; }
    entries.sort((a, b) => a.name.localeCompare(b.name));
    for (const e of entries) {
      const abs = join(dir, e.name);
      const rel = relative(root, abs).split(sep).join('/');
      yield { e, abs, rel };
      if (e.isDirectory() && !SKIP_DIRS.has(e.name) && depth < 12) yield* this.#walk(abs, root, depth + 1);
    }
  }

  async #list(settings, { path = '.', recursive = false }) {
    const { abs, rel } = await this.#path(settings, path);
    if (!(await stat(abs)).isDirectory()) throw new Error(rel + ' is a file');
    const out = [];
    if (!recursive) {
      const entries = (await readdir(abs, { withFileTypes: true })).sort((a, b) => a.name.localeCompare(b.name));
      for (const e of entries.slice(0, MAX_ENTRIES)) out.push(e.isDirectory() ? e.name + '/' : e.name);
      if (entries.length > MAX_ENTRIES) out.push('[' + (entries.length - MAX_ENTRIES) + ' more]');
    } else {
      for await (const { e, rel: r } of this.#walk(abs, abs)) {
        if (out.length >= MAX_ENTRIES) { out.push('[stopped at ' + MAX_ENTRIES + ' entries]'); break; }
        out.push(e.isDirectory() ? r + '/' : r);
      }
    }
    return cap((rel === '.' ? 'Working folder' : rel) + ':\n' + (out.join('\n') || '(empty)'));
  }

  async #find(settings, { pattern, path = '.' }) {
    if (typeof pattern !== 'string' || !pattern) throw new Error('pattern must be a non-empty string');
    const { abs } = await this.#path(settings, path);
    const re = globToRegExp(pattern.replace(/^\.\//, ''));
    const plain = !pattern.includes('/');
    const out = [];
    for await (const { e, rel } of this.#walk(abs, abs)) {
      if (e.isDirectory()) continue;
      if (re.test(rel) || (plain && re.test(e.name))) out.push(rel);
      if (out.length >= MAX_MATCHES) { out.push('[stopped at ' + MAX_MATCHES + ' files]'); break; }
    }
    return cap(out.join('\n') || 'No files match ' + pattern);
  }

  async #search(settings, { query, path = '.', glob, ignore_case: ignoreCase = false }) {
    if (typeof query !== 'string' || !query) throw new Error('query must be a non-empty string');
    let re;
    try { re = new RegExp(query, ignoreCase ? 'i' : ''); } catch (err) { throw new Error('Invalid regular expression: ' + err.message); }
    const { abs } = await this.#path(settings, path);
    const only = glob ? globToRegExp(glob) : null;
    const out = [];
    let files = 0;
    outer: for await (const { e, abs: file, rel } of this.#walk(abs, abs)) {
      if (!e.isFile() || (only && !only.test(rel) && !only.test(e.name))) continue;
      if (++files > 20000) { out.push('[stopped after 20000 files]'); break; }
      let buf;
      try {
        if ((await stat(file)).size > 1024 * 1024) continue;
        buf = await readFile(file);
      } catch { continue; }
      if (isBinary(buf)) continue;
      const lines = buf.toString('utf8').split(/\r?\n/);
      for (let i = 0; i < lines.length; i++) {
        if (!re.test(lines[i])) continue;
        out.push(rel + ':' + (i + 1) + ': ' + lines[i].trim().slice(0, 300));
        if (out.length >= MAX_MATCHES) { out.push('[stopped at ' + MAX_MATCHES + ' matches]'); break outer; }
      }
    }
    return cap(out.join('\n') || 'No matches for /' + query + '/');
  }

  async #run(settings, { command, cwd = '.', timeout_seconds: seconds = 120 }, signal) {
    if (typeof command !== 'string' || !command.trim()) throw new Error('command must be a non-empty string');
    const dir = await this.#path(settings, cwd);
    const timeout = Math.min(600, Math.max(1, Number(seconds) || 120)) * 1000;
    const env = { ...process.env };
    if (process.platform !== 'win32')
      env.PATH = [env.PATH, '/opt/homebrew/bin', '/usr/local/bin', '/usr/bin', '/bin'].filter(Boolean).join(delimiter);
    const started = Date.now();
    return new Promise((done, fail) => {
      const child = spawn(command, { cwd: dir.abs, env, shell: true, windowsHide: true, detached: process.platform !== 'win32' });
      let output = '';
      const add = (chunk) => {
        output += chunk;
        // Keep the head and the tail: errors usually come last.
        if (output.length > 400000) output = output.slice(0, 100000) + '\n…\n' + output.slice(-200000);
      };
      child.stdout.on('data', add);
      child.stderr.on('data', add);
      let reason = '';
      const kill = (why) => {
        reason = why;
        try {
          if (process.platform === 'win32') spawn('taskkill', ['/pid', String(child.pid), '/T', '/F']);
          else process.kill(-child.pid, 'SIGKILL');
        } catch { child.kill('SIGKILL'); }
      };
      const timer = setTimeout(() => kill('timed out after ' + timeout / 1000 + ' s'), timeout);
      const onAbort = () => kill('stopped');
      signal?.addEventListener('abort', onAbort, { once: true });
      child.on('error', (err) => { clearTimeout(timer); fail(err); });
      child.on('close', (code) => {
        clearTimeout(timer);
        signal?.removeEventListener('abort', onAbort);
        if (signal?.aborted) return fail(new Error('Stopped'));
        const head = '$ ' + command + '\n(exit code ' + (code ?? 'none') + (reason ? ', ' + reason : '') + ', ' + ((Date.now() - started) / 1000).toFixed(1) + ' s)\n';
        let body = output.trimEnd() || '(no output)';
        if (Buffer.byteLength(body) > TOOL_RESULT_LIMIT - 200) {
          const half = Math.floor((TOOL_RESULT_LIMIT - 300) / 2);
          body = Buffer.from(body).subarray(0, half).toString() + '\n[… output shortened …]\n' + Buffer.from(body).subarray(-half).toString();
        }
        done({ text: head + body, isError: code !== 0 || !!reason });
      });
    });
  }
}
