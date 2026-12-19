import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { once } from 'node:events';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Archive } from '../src/archive.js';
import { WebTools, htmlToText, isPrivateAddress, parseBing, parseDuckDuckGo } from '../src/web.js';
import { AgentService } from '../app/main/service.mjs';
import { SettingsStore, defaults } from '../app/main/store.mjs';
import { startFixture } from './fixture-server.mjs';

const bingHtml = `<ol id="b_results">
<li class="b_algo" data-id=""><div class="b_tpcn"><a class="tilk" href="https://weather.com.cn/">site</a></div>
<h2><a target="_blank" href="https://www.bing.com/ck/a?!&amp;&amp;p=abc&amp;u=a1${Buffer.from('https://www.weather.com.cn/weather/101010100.shtml').toString('base64url')}&amp;ntb=1" h="ID=SERP">北京天气预报 - <strong>中国天气网</strong></a></h2>
<div class="b_caption"><p class="b_lineclamp2">2026-12-18 · 北京今天晴，&amp; 最高 3&#8451; …阅读更多</p></div></li>
<li class="b_algo"><h2><a href="https://example.com/b">Second</a></h2><div class="b_caption"><p>Two</p></div></li>
<li class="b_ad"><h2><a href="https://ads.example">Ad</a></h2></li>
</ol>`;

const ddgHtml = `<div class="result results_links result--ad"><a rel="nofollow" class="result__a" href="https://duckduckgo.com/y.js?ad">Ad</a></div>
<div class="result results_links results_links_deep web-result "><div class="links_main links_deep result__body">
<h2 class="result__title"><a rel="nofollow" class="result__a" href="//duckduckgo.com/l/?uddg=https%3A%2F%2Fexample.org%2Fweather%3Fcity%3Dbj&amp;rut=x">Beijing <b>weather</b></a></h2>
<a class="result__snippet" href="//duckduckgo.com/l/?uddg=x">Sunny, high of 3&deg;C</a></div></div>`;

test('Bing and DuckDuckGo result pages are parsed, tracking links unwrapped and ads skipped', () => {
  assert.deepEqual(parseBing(bingHtml), [
    { title: '北京天气预报 - 中国天气网', url: 'https://www.weather.com.cn/weather/101010100.shtml', snippet: '北京今天晴，& 最高 3℃ …' },
    { title: 'Second', url: 'https://example.com/b', snippet: 'Two' },
  ]);
  assert.deepEqual(parseDuckDuckGo(ddgHtml), [
    { title: 'Beijing weather', url: 'https://example.org/weather?city=bj', snippet: 'Sunny, high of 3°C' },
  ]);
});

test('pages become readable text', () => {
  const article = '<p>' + 'Body text. '.repeat(60) + '</p>';
  const { title, text } = htmlToText(`<html><head><title>T &amp; U</title><style>.x{}</style></head><body>
    <nav><a>Home</a><a>About</a></nav><article><h1>Heading</h1>${article}<ul><li>one</li><li>two</li></ul>
    <script>alert(1)</script></article><footer>© footer</footer></body></html>`);
  assert.equal(title, 'T & U');
  assert.match(text, /^# Heading\n\nBody text\./);
  assert.match(text, /- one\n- two/);
  assert.ok(!/Home|alert|footer/.test(text));
});

test('private and loopback addresses are recognised', () => {
  for (const a of ['127.0.0.1', '10.1.2.3', '192.168.1.1', '172.20.0.1', '169.254.169.254', '100.64.0.1', '::1', 'fd00::1', 'fe80::1', '::ffff:127.0.0.1'])
    assert.equal(isPrivateAddress(a), true, a);
  for (const a of ['8.8.8.8', '172.32.0.1', '2606:4700::1111'])
    assert.equal(isPrivateAddress(a), false, a);
});

test('fetch_page refuses this computer and the local network', async () => {
  const web = new WebTools({ fetch: () => assert.fail('must not fetch'), resolve: async (h) => [{ address: h === 'intranet.example' ? '10.0.0.5' : '93.184.216.34' }] });
  await assert.rejects(web.page('http://localhost:8080/'), /local network/);
  await assert.rejects(web.page('http://127.0.0.1/'), /local network/);
  await assert.rejects(web.page('http://intranet.example/'), /local network/);
  await assert.rejects(web.page('file:///etc/passwd'), /http/);
});

test('fetch_page decodes GBK pages and reports non-text content', async (t) => {
  const gbk = Buffer.from([0xb1, 0xb1, 0xbe, 0xa9]); // 北京 in GBK
  const server = createServer((req, res) => {
    if (req.url === '/pdf') { res.setHeader('content-type', 'application/pdf'); return res.end('%PDF'); }
    res.setHeader('content-type', 'text/html; charset=gbk');
    res.end(Buffer.concat([Buffer.from('<html><head><title>t</title></head><body><p>'), gbk, Buffer.from('</p></body></html>')]));
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => server.close());
  const base = 'http://127.0.0.1:' + server.address().port;
  const web = new WebTools({ allowPrivate: true });
  assert.match(await web.page(base + '/'), /Title: t\n\n北京/);
  assert.match(await web.page(base + '/pdf'), /application\/pdf, not a text page/);
});

test('auto search falls back from Bing to DuckDuckGo; keyed providers send their key', async () => {
  const seen = [];
  const fake = async (url, init = {}) => {
    seen.push({ url, init });
    if (url.includes('bing.com')) throw new Error('fetch failed');
    if (url.includes('duckduckgo')) return new Response(ddgHtml, { headers: { 'content-type': 'text/html' } });
    if (url.includes('tavily')) return Response.json({ results: [{ title: 'T', url: 'https://t.example', content: 'c' }] });
    throw new Error('unexpected ' + url);
  };
  const web = new WebTools({ fetch: fake });
  const out = await web.call('web_search', { query: '北京 天气' }, { provider: 'auto' });
  assert.match(out.text, /^1\. Beijing weather\n {3}https:\/\/example\.org\/weather\?city=bj\n {3}Sunny/);
  assert.match(out.text, /\(duckduckgo\)$/);
  assert.match(seen[0].url, /bing\.com\/search\?q=%E5%8C%97%E4%BA%AC/);
  await web.call('web_search', { query: 'x', count: 3 }, { provider: 'tavily', apiKey: 'tv-key' });
  assert.equal(seen.at(-1).init.headers.authorization, 'Bearer tv-key');
  assert.equal(JSON.parse(seen.at(-1).init.body).max_results, 3);
  await assert.rejects(new WebTools({ fetch: async () => { throw new Error('offline'); } }).search('x', 5, {}), /Web search failed \(bing: offline; duckduckgo: offline\)/);
});

test('chat turns get web tools by default and the search result reaches the model', async (t) => {
  const fixture = await startFixture({ toolArgs: { query: 'beijing weather' } });
  const dir = mkdtempSync(join(tmpdir(), 'jev-web-'));
  const archive = new Archive(join(dir, 'data'));
  const store = new SettingsStore(join(dir, 'settings.json'));
  store.update({ ...defaults(), localTools: { enabled: false }, providers: { ...defaults().providers, vllm: { baseUrl: fixture.baseUrl, apiKey: 'k' } } });
  const web = new WebTools({ fetch: async () => new Response(ddgHtml, { headers: { 'content-type': 'text/html' } }) });
  const service = new AgentService({ archive, store, web });
  t.after(async () => { await service.close(); archive.close(); await fixture.close(); rmSync(dir, { recursive: true, force: true }); });
  const result = await service.send({ requestId: 'r', session: 's', prompt: '北京天气', backend: 'vllm' });
  const first = fixture.calls.find((c) => c.path.endsWith('/chat/completions')).body;
  assert.deepEqual(first.tools.map((x) => x.function.name), ['web_search', 'fetch_page']);
  assert.match(result.reply, /^Tool said: 1\. Beijing weather/);
  const [turn] = service.history('s');
  assert.equal(turn.tools[0].server, 'Web');
  assert.equal(turn.tools[0].status, 'done');
});

test('web tools can be turned off', async (t) => {
  const fixture = await startFixture();
  const dir = mkdtempSync(join(tmpdir(), 'jev-web-'));
  const archive = new Archive(join(dir, 'data'));
  const store = new SettingsStore(join(dir, 'settings.json'));
  store.update({ ...defaults(), webTools: { ...defaults().webTools, enabled: false }, localTools: { enabled: false }, providers: { ...defaults().providers, vllm: { baseUrl: fixture.baseUrl, apiKey: 'k' } } });
  const service = new AgentService({ archive, store });
  t.after(async () => { await service.close(); archive.close(); await fixture.close(); rmSync(dir, { recursive: true, force: true }); });
  await service.send({ requestId: 'r', session: 's', prompt: 'hi', backend: 'vllm' });
  assert.equal(fixture.calls.at(-1).body.tools, undefined);
});
