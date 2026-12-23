'use strict';
// Talking to a model for the tutor. Two providers:
//   anthropic          Claude, through the official SDK
//   openai-compatible  any server that speaks the OpenAI chat API: a local model
//                      under Ollama, llama.cpp's server, LM Studio, vLLM, ...
//
// A conversation is a list of { role: 'user' | 'assistant', content } turns. The
// first user turn carries the context for where the learner was when they asked.

const DEFAULTS = {
  anthropic: { model: 'claude-opus-5-5' },
  'openai-compatible': { model: 'qwen2.5-coder:14b', baseUrl: 'http://localhost:11434/v1' },
};

// Calls `onText` with each piece of the reply as it arrives. Resolves with the
// whole reply, and any line the tutor wrote for the learner record separated out.
async function ask({ provider = 'anthropic', model, apiKey, baseUrl, system, turns, onText = () => {}, signal }) {
  const settings = { ...DEFAULTS[provider], ...(model ? { model } : {}), ...(baseUrl ? { baseUrl } : {}) };
  let text;
  if (provider === 'anthropic') text = await anthropic({ ...settings, apiKey, system, turns, onText, signal });
  else if (provider === 'openai-compatible') text = await openaiCompatible({ ...settings, apiKey, system, turns, onText, signal });
  else throw new Error(`no tutor provider '${provider}'`);
  return splitObservations(text);
}

async function anthropic({ model, apiKey, system, turns, onText, signal }) {
  const { default: Anthropic } = require('@anthropic-ai/sdk');
  const client = new Anthropic(apiKey ? { apiKey } : {});
  // The system prompt (tutor rules, project overview, concepts) is the same for
  // every question in a project, so it is cached. The learner's place and the
  // nearby notes change each time, and go in the conversation.
  const stream = client.beta.messages.stream({
    model,
    max_tokens: 16000,
    system: [{ type: 'text', text: system, cache_control: { type: 'ephemeral' } }],
    messages: turns,
    thinking: { type: 'adaptive' },
    output_config: { effort: 'medium' },
    // If a request is declined, let the API retry it on a suitable model.
    betas: ['server-side-fallback-2026-07-01'],
    fallbacks: 'default',
  }, { signal });
  for await (const event of stream) {
    if (event.type === 'content_block_delta' && event.delta.type === 'text_delta') onText(event.delta.text);
  }
  const message = await stream.finalMessage();
  if (message.stop_reason === 'refusal') {
    const why = message.stop_details && message.stop_details.explanation;
    throw new Error(`the model declined to answer${why ? `: ${why}` : ''}`);
  }
  return message.content.filter((b) => b.type === 'text').map((b) => b.text).join('');
}

async function openaiCompatible({ model, baseUrl, apiKey, system, turns, onText, signal }) {
  const url = `${baseUrl.replace(/\/$/, '')}/chat/completions`;
  const response = await fetch(url, {
    method: 'POST',
    headers: { 'content-type': 'application/json', ...(apiKey ? { authorization: `Bearer ${apiKey}` } : {}) },
    body: JSON.stringify({ model, stream: true, messages: [{ role: 'system', content: system }, ...turns] }),
    signal,
  });
  if (!response.ok) throw new Error(`${url}: ${response.status} ${await response.text()}`);
  let whole = '';
  let buffered = '';
  const decoder = new TextDecoder();
  for await (const chunk of response.body) {
    buffered += decoder.decode(chunk, { stream: true });
    let nl;
    while ((nl = buffered.indexOf('\n')) >= 0) {
      const line = buffered.slice(0, nl).trim();
      buffered = buffered.slice(nl + 1);
      if (!line.startsWith('data:')) continue;
      const data = line.slice(5).trim();
      if (data === '[DONE]') return whole;
      const piece = JSON.parse(data).choices?.[0]?.delta?.content;
      if (piece) {
        whole += piece;
        onText(piece);
      }
    }
  }
  return whole;
}

function splitObservations(text) {
  const observations = [];
  const kept = text.split('\n').filter((line) => {
    const m = /^\s*LEARNER:\s*(.+)$/.exec(line);
    if (m) observations.push(m[1].trim());
    return !m;
  });
  return { text: kept.join('\n').trim(), observations };
}

// The first user turn: context, then the question.
function firstTurn(context, question) {
  return `${context}\n\n# The learner asks\n${question}`;
}

module.exports = { ask, firstTurn, splitObservations, DEFAULTS };
