// OpenAI-compatible fixture that also speaks System One and returns the
// semantic-router headers. Used by the service tests and the screenshot run.
import { createServer } from 'node:http';
import { once } from 'node:events';

export const sampleReply = [
  'Sales peaked in **March** at about $48k, up 22% from February.',
  '',
  '| Month | Sales |',
  '| --- | --- |',
  '| January | $35k |',
  '| February | $39k |',
  '| March | $48k |',
  '',
  '```python',
  'growth = (48 - 39) / 39',
  'print(f"{growth:.0%}")',
  '```',
].join('\n');

export async function startFixture({ reply: baseReply = sampleReply, delay = 0, toolArgs = { a: 2, b: 3 } } = {}) {
  const calls = [];
  const server = createServer(async (req, res) => {
    let data = '';
    for await (const chunk of req) data += chunk;
    const body = data ? JSON.parse(data) : {};
    let reply = baseReply;
    calls.push({ path: req.url, method: req.method, body, headers: req.headers });
    if (req.url.endsWith('/models')) {
      res.setHeader('content-type', 'application/json');
      return res.end(JSON.stringify({ data: [{ id: 'vllm-sr/auto' }] }));
    }
    if (req.url.endsWith('/systemone')) {
      res.setHeader('content-type', 'application/json');
      const answers = {};
      for (const [id, q] of Object.entries(body.questions ?? {}))
        answers[id] = q.type === 'choice'
          ? { type: 'choice', choice: Object.keys(q.criteria)[0] }
          : { type: q.type, [q.type]: 0.82 };
      return res.end(JSON.stringify({ answers }));
    }
    const served = body.model === 'vllm-sr/auto' ? 'qwen3-32b' : body.model;
    // With tools offered, ask for the first one, then answer with its result.
    const toolResult = body.messages?.findLast((m) => m.role === 'tool');
    let toolCalls;
    if (body.tools?.length && !toolResult && body.tool_choice !== 'none')
      toolCalls = [{ id: 'call_1', type: 'function', function: { name: body.tools[0].function.name, arguments: JSON.stringify(toolArgs) } }];
    if (toolResult) reply = 'Tool said: ' + toolResult.content;
    res.setHeader('x-vsr-selected-model', served);
    if (req.headers['x-vsr-debug']) {
      res.setHeader('x-vsr-selected-decision', 'business_analysis');
      res.setHeader('x-vsr-trace', 'signals=domain:business,complexity:low; decision=business_analysis; model=' + served);
    }
    if (!body.stream) {
      res.setHeader('content-type', 'application/json');
      return res.end(JSON.stringify({ model: served, choices: [{ message: toolCalls
        ? { content: null, tool_calls: toolCalls }
        : { content: reply } }] }));
    }
    if (toolCalls) {
      res.setHeader('content-type', 'text/event-stream');
      const [call] = toolCalls;
      const args = call.function.arguments;
      res.write('data: ' + JSON.stringify({ model: served, choices: [{ delta: { tool_calls: [{ index: 0, id: call.id, type: 'function', function: { name: call.function.name, arguments: args.slice(0, 5) } }] } }] }) + '\n\n');
      res.write('data: ' + JSON.stringify({ model: served, choices: [{ delta: { tool_calls: [{ index: 0, function: { arguments: args.slice(5) } }] } }] }) + '\n\n');
      return res.end('data: [DONE]\n\n');
    }
    res.setHeader('content-type', 'text/event-stream');
    for (const piece of reply.match(/[\s\S]{1,12}/g)) {
      if (res.destroyed) return;
      res.write('data: ' + JSON.stringify({ model: served, choices: [{ delta: { content: piece } }] }) + '\n\n');
      if (delay) await new Promise((r) => setTimeout(r, delay));
    }
    res.end('data: [DONE]\n\n');
  });
  server.listen(Number(process.env.FIXTURE_PORT || 0), '127.0.0.1');
  await once(server, 'listening');
  return {
    calls,
    baseUrl: 'http://127.0.0.1:' + server.address().port + '/v1',
    close: () => new Promise((resolve) => { server.closeAllConnections(); server.close(resolve); }),
  };
}

if (process.env.FIXTURE_MAIN) {
  const fixture = await startFixture({ delay: Number(process.env.FIXTURE_DELAY || 0) });
  console.log(fixture.baseUrl);
}
