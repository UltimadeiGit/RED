'use strict';
// The tutor's providers, against local stand-ins for the real servers.
const test = require('node:test');
const assert = require('node:assert');
const http = require('http');
const { ask } = require('../core/tutor');

function serve(handler) {
  return new Promise((resolve) => {
    const server = http.createServer((req, res) => {
      let body = '';
      req.on('data', (c) => (body += c));
      req.on('end', () => handler(req, JSON.parse(body || '{}'), res));
    });
    server.listen(0, '127.0.0.1', () => resolve(server));
  });
}

function sse(res, events) {
  res.writeHead(200, { 'content-type': 'text/event-stream' });
  for (const [name, data] of events) res.write(`${name ? `event: ${name}\n` : ''}data: ${typeof data === 'string' ? data : JSON.stringify(data)}\n\n`);
  res.end();
}

test('anthropic: system is cached, reply streams, learner lines are split off', async () => {
  let seen;
  const server = await serve((req, body, res) => {
    seen = { url: req.url, headers: req.headers, body };
    const msg = { id: 'm', type: 'message', role: 'assistant', model: body.model, content: [], stop_reason: null, usage: { input_tokens: 1, output_tokens: 0 } };
    sse(res, [
      ['message_start', { type: 'message_start', message: msg }],
      ['content_block_start', { type: 'content_block_start', index: 0, content_block: { type: 'text', text: '' } }],
      ['content_block_delta', { type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: 'What do you expect ' } }],
      ['content_block_delta', { type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: 'finish to do?\nLEARNER: thinks jobs are deleted when leased' } }],
      ['content_block_stop', { type: 'content_block_stop', index: 0 }],
      ['message_delta', { type: 'message_delta', delta: { stop_reason: 'end_turn' }, usage: { output_tokens: 9 } }],
      ['message_stop', { type: 'message_stop' }],
    ]);
  });
  process.env.ANTHROPIC_BASE_URL = `http://127.0.0.1:${server.address().port}`;
  const pieces = [];
  const out = await ask({
    provider: 'anthropic', apiKey: 'test', system: 'RULES', turns: [{ role: 'user', content: 'why?' }],
    onText: (t) => pieces.push(t),
  });
  server.close();
  delete process.env.ANTHROPIC_BASE_URL;
  assert.strictEqual(out.text, 'What do you expect finish to do?');
  assert.deepStrictEqual(out.observations, ['thinks jobs are deleted when leased']);
  assert.strictEqual(pieces.length, 2);
  assert.match(seen.url, /\/v1\/messages/);
  assert.strictEqual(seen.body.model, 'claude-opus-5-5');
  assert.deepStrictEqual(seen.body.system[0].cache_control, { type: 'ephemeral' });
  assert.strictEqual(seen.body.fallbacks, 'default');
  assert.match(seen.headers['anthropic-beta'], /server-side-fallback-2026-07-01/);
  assert.strictEqual(seen.body.stream, true);
});

test('openai-compatible: streams from a local server', async () => {
  let seen;
  const server = await serve((req, body, res) => {
    seen = body;
    sse(res, [
      [null, { choices: [{ delta: { content: 'Try ' } }] }],
      [null, { choices: [{ delta: { content: 'the stepper.' } }] }],
      [null, '[DONE]'],
    ]);
  });
  const out = await ask({
    provider: 'openai-compatible', baseUrl: `http://127.0.0.1:${server.address().port}/v1`,
    system: 'RULES', turns: [{ role: 'user', content: 'hi' }],
  });
  server.close();
  assert.strictEqual(out.text, 'Try the stepper.');
  assert.deepStrictEqual(seen.messages[0], { role: 'system', content: 'RULES' });
  assert.strictEqual(seen.model, 'qwen2.5-coder:14b');
});
