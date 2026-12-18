// Collect streamed tool-call fragments, which arrive keyed by index.
function addToolDeltas(calls, deltas) {
  for (const d of deltas ?? []) {
    const call = (calls[d.index ?? calls.length] ??= { id: '', type: 'function', function: { name: '', arguments: '' } });
    if (d.id) call.id = d.id;
    if (d.function?.name) call.function.name += d.function.name;
    if (d.function?.arguments) call.function.arguments += d.function.arguments;
  }
}

// SSE events may cross network packets, including inside a UTF-8 character.
export async function readCompletion(response, onText) {
  const parts = [];
  const toolCalls = [];
  let model;
  let pending = '';
  const done = () => ({ reply: parts.join(''), model, toolCalls: toolCalls.filter(Boolean) });
  for await (const text of response.body.pipeThrough(new TextDecoderStream())) {
    pending += text;
    const events = pending.split(/\r?\n\r?\n/);
    pending = events.pop();
    for (const event of events) {
      const data = event.split(/\r?\n/).filter(line => line.startsWith('data:'))
        .map(line => line.slice(5).trimStart()).join('\n');
      if (!data) continue;
      if (data === '[DONE]') return done();
      const chunk = JSON.parse(data);
      if (chunk.error) throw new Error('The server reported a streaming failure.');
      if (typeof chunk.model === 'string') model = chunk.model;
      const delta = chunk.choices?.[0]?.delta;
      if (typeof delta?.content === 'string' && delta.content.length) {
        parts.push(delta.content);
        onText?.(delta.content);
      }
      addToolDeltas(toolCalls, delta?.tool_calls);
    }
  }
  throw new Error('The stream ended before the completion marker. This turn was not saved.');
}
