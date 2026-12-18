import { lookup } from 'node:dns/promises';
import { isIP } from 'node:net';
import { TOOL_RESULT_LIMIT } from './mcp.js';

/**
 * Built-in web tools: search and page reading with no server to install.
 * Search works without a key through Bing or DuckDuckGo result pages, or
 * through Tavily, Brave or a SearXNG instance when configured.
 */

export const SEARCH_PROVIDERS = ['auto', 'bing', 'duckduckgo', 'tavily', 'brave', 'searxng'];
const PAGE_LIMIT = 2 * 1024 * 1024;
const BROWSER_UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36';

const entities = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', ndash: '–', mdash: '—', hellip: '…', laquo: '«', raquo: '»', middot: '·', copy: '©', reg: '®', trade: '™', rsquo: '’', lsquo: '‘', rdquo: '”', ldquo: '“', times: '×', deg: '°' };
export function decodeEntities(text) {
  return text.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (m, code) => {
    if (code[0] === '#') {
      const n = code[1].toLowerCase() === 'x' ? parseInt(code.slice(2), 16) : parseInt(code.slice(1), 10);
      try { return String.fromCodePoint(n); } catch { return m; }
    }
    return entities[code.toLowerCase()] ?? m;
  });
}
const stripTags = (html) => decodeEntities(html.replace(/<[^>]+>/g, '')).replace(/\s+/g, ' ').trim();

/** Turn an HTML page into readable text: title, headings, paragraphs and lists. */
export function htmlToText(html) {
  const title = stripTags(html.match(/<title[^>]*>([\s\S]*?)<\/title>/i)?.[1] ?? '');
  let body = html
    .replace(/<!--[\s\S]*?-->/g, '')
    .replace(/<(script|style|noscript|svg|template|iframe|head|canvas|select)\b[\s\S]*?<\/\1>/gi, '');
  // Prefer the main content when the page marks it.
  const article = [...body.matchAll(/<article\b[\s\S]*?<\/article>/gi)].map((m) => m[0])
    .sort((a, b) => b.length - a.length)[0];
  const main = body.match(/<main\b[\s\S]*?<\/main>/i)?.[0];
  const chosen = article && article.length > 500 ? article : main && main.length > 500 ? main : body;
  body = chosen
    .replace(/<(nav|footer|aside|form)\b[\s\S]*?<\/\1>/gi, '')
    .replace(/<h([1-6])\b[^>]*>([\s\S]*?)<\/h\1>/gi, (_, n, t) => '\n\n' + '#'.repeat(Number(n)) + ' ' + stripTags(t) + '\n\n')
    .replace(/<li\b[^>]*>/gi, '\n- ')
    .replace(/<(td|th)\b[^>]*>/gi, ' | ')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/?(p|div|section|article|main|header|tr|table|ul|ol|blockquote|pre|dl|dt|dd|figure|figcaption)\b[^>]*>/gi, '\n\n');
  const text = decodeEntities(body.replace(/<[^>]+>/g, ''))
    .split('\n')
    .map((line) => line.replace(/[ \t\u00a0]+/g, ' ').trim())
    .filter((line, i, all) => line || (all[i - 1] && all[i - 1].trim()))
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
  return { title, text };
}

/** Bing wraps results in tracking links: …/ck/a?…&u=a1<base64url of the target>. */
function unwrapBing(href) {
  const url = decodeEntities(href);
  const u = url.match(/[?&]u=a1([^&]+)/)?.[1];
  if (/bing\.com\/ck\/a/.test(url) && u) {
    try { return Buffer.from(u.replace(/-/g, '+').replace(/_/g, '/'), 'base64').toString('utf8'); } catch {}
  }
  return url;
}

export function parseBing(html) {
  const results = [];
  for (const chunk of html.split(/<li[^>]+class="[^"]*\bb_algo\b[^"]*"/i).slice(1)) {
    const link = chunk.match(/<h2[^>]*>\s*<a[^>]*href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/i);
    if (!link) continue;
    const snippet = chunk.match(/<p[^>]*>([\s\S]*?)<\/p>/i)?.[1] ?? '';
    const url = unwrapBing(link[1]);
    if (!/^https?:\/\//.test(url)) continue;
    results.push({
      title: stripTags(link[2]),
      url,
      // Drop the date prefix and Bing's own "Read more" link text.
      snippet: stripTags(snippet).replace(/^\S+ · /, '').replace(/\s*(阅读更多|閱讀更多|Read more|See more)$/i, ''),
    });
  }
  return results;
}

export function parseDuckDuckGo(html) {
  const results = [];
  for (const chunk of html.split(/<div[^>]+class="[^"]*\bresult\b[^"]*"/i).slice(1)) {
    if (/result--ad\b/.test(chunk.slice(0, 200))) continue;
    const link = chunk.match(/<a[^>]*class="[^"]*\bresult__a\b[^"]*"[^>]*href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/i)
      ?? chunk.match(/<a[^>]*href="([^"]+)"[^>]*class="[^"]*\bresult__a\b[^"]*"[^>]*>([\s\S]*?)<\/a>/i);
    if (!link) continue;
    let url = decodeEntities(link[1]);
    const target = url.match(/[?&]uddg=([^&]+)/)?.[1];
    if (target) url = decodeURIComponent(target);
    if (url.startsWith('//')) url = 'https:' + url;
    if (!/^https?:\/\//.test(url) || /duckduckgo\.com\/y\.js/.test(url)) continue;
    const snippet = chunk.match(/class="[^"]*\bresult__snippet\b[^"]*"[^>]*>([\s\S]*?)<\/(a|div|td)>/i)?.[1] ?? '';
    results.push({ title: stripTags(link[2]), url, snippet: stripTags(snippet) });
  }
  return results;
}

/** Hosts a page fetch may not reach: this computer and private networks. */
export function isPrivateAddress(address) {
  if (isIP(address) === 4) {
    const [a, b] = address.split('.').map(Number);
    return a === 0 || a === 10 || a === 127 || (a === 100 && b >= 64 && b < 128) || (a === 169 && b === 254)
      || (a === 172 && b >= 16 && b < 32) || (a === 192 && b === 168) || a >= 224;
  }
  const v6 = address.toLowerCase().replace(/^\[|\]$/g, '');
  if (v6.startsWith('::ffff:')) return isPrivateAddress(v6.slice(7));
  return v6 === '::' || v6 === '::1' || /^f[cd]/.test(v6) || /^fe[89ab]/.test(v6) || /^ff/.test(v6);
}

async function assertPublic(url, resolve) {
  const host = url.hostname.replace(/^\[|\]$/g, '');
  if (/^localhost$|\.localhost$|\.local$|\.internal$/i.test(host))
    throw new Error('Pages on this computer or the local network cannot be fetched');
  const addresses = isIP(host) ? [host] : (await resolve(host)).map((a) => a.address);
  if (addresses.some(isPrivateAddress))
    throw new Error('Pages on this computer or the local network cannot be fetched');
}

function charsetOf(contentType, bytes) {
  const header = contentType.match(/charset=["']?([\w-]+)/i)?.[1];
  if (header) return header;
  const head = Buffer.from(bytes.subarray(0, 2048)).toString('latin1');
  return head.match(/<meta[^>]+charset=["']?([\w-]+)/i)?.[1] ?? 'utf-8';
}

async function readLimited(response, limit) {
  const chunks = [];
  let size = 0;
  if (!response.body) return new Uint8Array(await response.arrayBuffer()).subarray(0, limit);
  for await (const chunk of response.body) {
    chunks.push(chunk);
    size += chunk.length;
    if (size >= limit) break;
  }
  return Buffer.concat(chunks.map((c) => Buffer.from(c))).subarray(0, limit);
}

function cap(text, limit = TOOL_RESULT_LIMIT) {
  if (Buffer.byteLength(text) <= limit) return text;
  return Buffer.from(text).subarray(0, limit).toString().replace(/\uFFFD$/, '') + '\n[page truncated at ' + limit + ' bytes]';
}

export class WebTools {
  /**
   * fetch: the request function (Electron's net.fetch in the app, so the
   * system proxy applies). resolve: DNS lookup for the private-address guard.
   */
  constructor({ fetch: fetchImpl = globalThis.fetch, resolve = (h) => lookup(h, { all: true }), allowPrivate = false } = {}) {
    this.fetch = fetchImpl;
    this.resolve = resolve;
    this.allowPrivate = allowPrivate;
  }

  /** Function definitions for the model. */
  definitions(settings = {}) {
    const today = new Date().toISOString().slice(0, 10);
    const common = { server: 'Web', serverId: 'web', builtin: true, confirm: settings.confirm === true };
    return [
      {
        ...common,
        name: 'web_search',
        tool: 'web_search',
        description: 'Search the web for current information such as news, weather, prices or documentation. Returns titles, URLs and snippets; call fetch_page to read a result in full. Today is ' + today + '.',
        parameters: {
          type: 'object',
          properties: {
            query: { type: 'string', description: 'Search terms, in the language most likely to find good results' },
            count: { type: 'integer', minimum: 1, maximum: 10, description: 'Number of results, default 6' },
          },
          required: ['query'],
        },
      },
      {
        ...common,
        name: 'fetch_page',
        tool: 'fetch_page',
        description: 'Download a public web page and return its readable text (long pages are cut). Use it to read search results or a URL the user gives.',
        parameters: {
          type: 'object',
          properties: { url: { type: 'string', description: 'An http(s) URL' } },
          required: ['url'],
        },
      },
    ];
  }

  async call(name, args, settings = {}, signal) {
    if (name === 'web_search') {
      if (typeof args.query !== 'string' || !args.query.trim()) throw new Error('query must be a non-empty string');
      const count = Math.min(10, Math.max(1, Number.isInteger(args.count) ? args.count : 6));
      const { provider, results } = await this.search(args.query.trim(), count, settings, signal);
      if (!results.length) return { text: 'No results for: ' + args.query };
      return {
        text: cap(results.map((r, i) => (i + 1) + '. ' + r.title + '\n   ' + r.url + (r.snippet ? '\n   ' + r.snippet : '')).join('\n\n')
          + '\n\n(' + provider + ')'),
      };
    }
    if (name === 'fetch_page') return { text: await this.page(args.url, signal) };
    throw new Error('Unknown tool: ' + name);
  }

  #signal(signal, ms) {
    return signal ? AbortSignal.any([signal, AbortSignal.timeout(ms)]) : AbortSignal.timeout(ms);
  }

  async #get(url, signal, headers = {}) {
    const response = await this.fetch(url, {
      headers: { 'user-agent': BROWSER_UA, 'accept-language': 'zh-CN,zh;q=0.9,en;q=0.8', ...headers },
      redirect: 'follow',
      signal: this.#signal(signal, 15000),
    });
    if (!response.ok) throw new Error('HTTP ' + response.status + ' from ' + new URL(url).hostname);
    return response;
  }

  async #searchWith(provider, query, count, settings, signal) {
    const q = encodeURIComponent(query);
    switch (provider) {
      case 'bing': {
        const html = await (await this.#get('https://www.bing.com/search?q=' + q + '&count=' + Math.max(count, 10), signal)).text();
        return parseBing(html);
      }
      case 'duckduckgo': {
        const html = await (await this.#get('https://html.duckduckgo.com/html/?q=' + q, signal)).text();
        // DuckDuckGo answers suspected bots with a challenge page instead of results.
        if (/anomaly-modal|challenge-form/.test(html) && !/result__a/.test(html))
          throw new Error('DuckDuckGo asked for a captcha');
        return parseDuckDuckGo(html);
      }
      case 'tavily': {
        if (!settings.apiKey) throw new Error('Add a Tavily API key in Settings > Tools');
        const response = await this.fetch('https://api.tavily.com/search', {
          method: 'POST',
          headers: { 'content-type': 'application/json', authorization: 'Bearer ' + settings.apiKey },
          body: JSON.stringify({ query, max_results: count }),
          signal: this.#signal(signal, 20000),
        });
        if (!response.ok) throw new Error('Tavily returned HTTP ' + response.status);
        return ((await response.json()).results ?? []).map((r) => ({ title: r.title ?? '', url: r.url, snippet: r.content ?? '' }));
      }
      case 'brave': {
        if (!settings.apiKey) throw new Error('Add a Brave Search API key in Settings > Tools');
        const response = await this.fetch('https://api.search.brave.com/res/v1/web/search?q=' + q + '&count=' + count, {
          headers: { accept: 'application/json', 'x-subscription-token': settings.apiKey },
          signal: this.#signal(signal, 15000),
        });
        if (!response.ok) throw new Error('Brave Search returned HTTP ' + response.status);
        return ((await response.json()).web?.results ?? []).map((r) => ({ title: stripTags(r.title ?? ''), url: r.url, snippet: stripTags(r.description ?? '') }));
      }
      case 'searxng': {
        if (!settings.baseUrl) throw new Error('Add your SearXNG URL in Settings > Tools');
        const base = settings.baseUrl.replace(/\/+$/, '');
        const response = await this.#get(base + '/search?format=json&q=' + q, signal, { accept: 'application/json' });
        return ((await response.json()).results ?? []).map((r) => ({ title: r.title ?? '', url: r.url, snippet: r.content ?? '' }));
      }
      default:
        throw new Error('Unknown search provider: ' + provider);
    }
  }

  /** Search with the chosen provider; `auto` tries Bing, then DuckDuckGo. */
  async search(query, count = 6, settings = {}, signal) {
    const provider = SEARCH_PROVIDERS.includes(settings.provider) ? settings.provider : 'auto';
    const order = provider === 'auto' ? ['bing', 'duckduckgo'] : [provider];
    const failures = [];
    for (const name of order) {
      try {
        const results = (await this.#searchWith(name, query, count, settings, signal)).slice(0, count);
        if (results.length || order.length === 1) return { provider: name, results };
        failures.push(name + ': no results');
      } catch (err) {
        if (signal?.aborted) throw err;
        failures.push(name + ': ' + (err?.message || err));
      }
    }
    throw new Error('Web search failed (' + failures.join('; ') + ')');
  }

  /** Download one public page as readable text. */
  async page(rawUrl, signal) {
    let url;
    try { url = new URL(String(rawUrl)); } catch { throw new Error('Not a valid URL: ' + rawUrl); }
    if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password)
      throw new Error('Only http(s) URLs without credentials can be fetched');
    if (!this.allowPrivate) await assertPublic(url, this.resolve);
    const response = await this.#get(url.href, signal, { accept: 'text/html,application/xhtml+xml,text/plain;q=0.9,*/*;q=0.5' });
    // Redirects are followed, so check where the page actually came from.
    if (!this.allowPrivate && response.url && response.url !== url.href) await assertPublic(new URL(response.url), this.resolve);
    const type = (response.headers.get('content-type') ?? '').toLowerCase();
    if (type && !/text\/|json|xml|javascript/.test(type))
      return 'This URL is ' + type.split(';')[0] + ', not a text page, so it cannot be read here.';
    const bytes = await readLimited(response, PAGE_LIMIT);
    let decoder;
    try { decoder = new TextDecoder(charsetOf(type, bytes)); } catch { decoder = new TextDecoder('utf-8'); }
    const raw = decoder.decode(bytes);
    const finalUrl = response.url || url.href;
    if (!/html|xml/.test(type) && !/^\s*</.test(raw)) return cap('URL: ' + finalUrl + '\n\n' + raw);
    const { title, text } = htmlToText(raw);
    return cap('URL: ' + finalUrl + (title ? '\nTitle: ' + title : '') + '\n\n' + (text || '(no readable text)'));
  }
}
