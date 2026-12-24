'use strict';
// Ways to run one agent task. Each runner takes a system prompt (the stable
// guides and examples) and a task prompt, works in the codebase's folder, and
// resolves with { text, cost } when the agent is done.
//
//   anthropic    Claude through the API, with RED's own tools (see tools.js):
//                reads anywhere in the codebase, writes only RED's files.
//   claude-code  the `claude` CLI, using its login: a Claude subscription, or
//                whatever account it's signed in with.
//   codex        the `codex` CLI (OpenAI).            Untested presets: check
//   gemini       the `gemini` CLI (Google).           them with --dry-run.
//   command      any command; the prompt goes to its stdin, or into {prompt}
//                or {prompt_file} in its arguments.

const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawn } = require('child_process');
const { tools } = require('./tools');

// --- the API ---------------------------------------------------------------------

function anthropicRunner({ model = 'claude-opus-5-5', apiKey, allowRun = false, effort = 'high', maxIterations = 80 } = {}) {
  return {
    name: `anthropic (${model})`,
    writesSafely: true,
    async run({ system, prompt, root, check, onText = () => {} }) {
      const { default: Anthropic } = require('@anthropic-ai/sdk');
      const { betaTool } = require('@anthropic-ai/sdk/helpers/beta/json-schema');
      const client = new Anthropic(apiKey ? { apiKey } : {});
      const runnable = tools(root, { allowRun, check }).map((t) => betaTool({
        name: t.name, description: t.description, inputSchema: t.inputSchema,
        // Large inputs (a whole .red file) arrive as they're written.
        eager_input_streaming: true,
        run: async (input) => {
          // A JSON-schema tool's input isn't checked by the SDK, so check it here.
          const wrong = badInput(t.inputSchema, input);
          if (wrong) return `error: ${wrong}`;
          try {
            return String(await t.run(input));
          } catch (e) {
            return `error: ${e.message}`;
          }
        },
      }));
      let runner = client.beta.messages.toolRunner({
        model,
        max_tokens: 64000,
        max_iterations: maxIterations,
        stream: true,
        // The guides and examples are the same for every task: cache them.
        system: [{ type: 'text', text: system, cache_control: { type: 'ephemeral' } }],
        messages: [{ role: 'user', content: prompt }],
        tools: runnable,
        thinking: { type: 'adaptive' },
        output_config: { effort },
        // If a request is declined, let the API retry it on a suitable model.
        betas: ['server-side-fallback-2026-07-01'],
        fallbacks: 'default',
      });
      const usage = { input: 0, output: 0, cacheRead: 0 };
      let last = null;
      for (let attempt = 0; ; attempt++) {
        try {
          for await (const turn of runner) {
            const message = await turn.finalMessage();
            attempt = 0;
            last = message;
            usage.input += message.usage?.input_tokens || 0;
            usage.output += message.usage?.output_tokens || 0;
            usage.cacheRead += message.usage?.cache_read_input_tokens || 0;
            for (const b of message.content) if (b.type === 'text' && b.text.trim()) onText(b.text);
            const toolUse = message.content.some((b) => b.type === 'tool_use');
            if (message.stop_reason === 'max_tokens' && toolUse) throw new TruncatedInput('a tool input was cut off at max_tokens');
            if (message.stop_reason === 'refusal') throw new Error('the model declined this task');
          }
          break;
        } catch (e) {
          // Only a tool input that couldn't be parsed at all is worth re-issuing.
          if (e instanceof Anthropic.APIError || e instanceof TruncatedInput || attempt >= 2 || /declined/.test(e.message)) throw e;
          runner = client.beta.messages.toolRunner({ ...runner.params });
        }
      }
      if (!last) throw new Error('the model returned nothing');
      const text = last.content.filter((b) => b.type === 'text').map((b) => b.text).join('\n');
      return { text, cost: `${usage.input} in (${usage.cacheRead} cached), ${usage.output} out tokens` };
    },
  };
}

class TruncatedInput extends Error {}

// What's wrong with a tool's input, against its (flat) schema, if anything.
function badInput(schema, input) {
  if (!input || typeof input !== 'object') return 'the input must be an object';
  for (const k of schema.required || []) if (!(k in input)) return `"${k}" is required`;
  for (const [k, v] of Object.entries(input)) {
    const want = schema.properties?.[k];
    if (!want) return `unknown field "${k}"`;
    if (want.type === 'string' && typeof v !== 'string') return `"${k}" must be a string`;
    if (want.type === 'integer' && !Number.isInteger(v)) return `"${k}" must be a whole number`;
  }
  return null;
}

// --- command-line agents ---------------------------------------------------------

const PRESETS = {
  // Claude Code, headless. acceptEdits lets it write files; without --allow-run
  // it has no shell at all. `restricted` also keeps it to the codebase's folder,
  // and away from the codebase's own hooks and settings.
  'claude-code': ({ model, allowRun, restricted }) => ({
    argv: ['claude', '-p', '--output-format', 'json',
      '--permission-mode', allowRun ? 'bypassPermissions' : 'acceptEdits',
      '--tools', allowRun ? 'Read,Glob,Grep,Write,Edit,Bash' : 'Read,Glob,Grep,Write,Edit',
      ...(restricted && !allowRun ? ['--restricted', '--strict-mcp-config'] : []),
      ...(model ? ['--model', model] : [])],
    input: 'stdin',
    parse: (out) => {
      const j = JSON.parse(out.trim().split('\n').filter((l) => l.startsWith('{')).pop());
      if (j.is_error) throw new Error(j.result || 'claude reported an error');
      return { text: j.result || '', cost: j.total_cost_usd != null ? `$${Number(j.total_cost_usd).toFixed(2)} (as reported by claude)` : '' };
    },
  }),
  codex: ({ model, allowRun }) => ({
    argv: ['codex', 'exec', '--skip-git-repo-check', '--sandbox', 'workspace-write',
      ...(allowRun ? ['--full-auto'] : []), ...(model ? ['--model', model] : []), '-'],
    input: 'stdin',
  }),
  gemini: ({ model, allowRun }) => ({
    argv: ['gemini', '--approval-mode', allowRun ? 'yolo' : 'auto_edit', ...(model ? ['--model', model] : []), '--prompt', '{prompt}'],
    input: 'arg',
  }),
};

function commandRunner({ preset, argv: custom, model, allowRun = false, restricted = false, timeoutMinutes = 60 } = {}) {
  const spec = custom ? { argv: custom, input: custom.some((a) => a.includes('{prompt')) ? 'arg' : 'stdin' } : PRESETS[preset]({ model, allowRun, restricted });
  return {
    name: custom ? custom[0] : preset,
    writesSafely: false,
    spec,
    run({ system, prompt, root, onText = () => {} }) {
      const whole = `${system}\n\n---\n\n${prompt}`;
      const file = path.join(os.tmpdir(), `red-task-${process.pid}-${Date.now()}.md`);
      fs.writeFileSync(file, whole);
      const argv = spec.argv.map((a) => a.replace('{prompt_file}', file).replace('{prompt}', whole));
      return new Promise((resolve, reject) => {
        const useShell = process.platform === 'win32' && isWindowsBatch(argv[0]);
        const child = spawn(argv[0], argv.slice(1), { cwd: root, stdio: ['pipe', 'pipe', 'pipe'], shell: useShell });
        let out = '';
        let err = '';
        const timer = setTimeout(() => child.kill('SIGTERM'), timeoutMinutes * 60_000);
        child.stdout.on('data', (d) => {
          out += d;
          if (!spec.parse) onText(String(d));
        });
        child.stderr.on('data', (d) => (err += d));
        child.on('error', (e) => reject(new Error(`cannot start ${argv[0]}: ${e.message}`)));
        child.on('close', (code) => {
          clearTimeout(timer);
          fs.rmSync(file, { force: true });
          if (code !== 0) return reject(new Error(`${argv[0]} exited with ${code}: ${(err || out).slice(-2000)}`));
          try {
            const result = spec.parse ? spec.parse(out) : { text: out, cost: '' };
            onText(result.text);
            resolve(result);
          } catch (e) {
            reject(new Error(`cannot read ${argv[0]}'s output: ${e.message}\n${out.slice(-1000)}`));
          }
        });
        if (spec.input === 'stdin') child.stdin.end(whole);
        else child.stdin.end();
      });
    },
  };
}

function makeRunner(opts) {
  const { runner = 'claude-code' } = opts;
  if (runner === 'anthropic') return anthropicRunner(opts);
  if (runner === 'command') {
    if (!opts.command) throw new Error('--runner command needs --command "program args..." ({prompt} or {prompt_file} optional)');
    return commandRunner({ ...opts, argv: splitArgs(opts.command) });
  }
  if (PRESETS[runner]) return commandRunner({ ...opts, preset: runner });
  throw new Error(`no runner '${runner}' (anthropic, claude-code, codex, gemini, command)`);
}

function splitArgs(s) {
  return (s.match(/"[^"]*"|'[^']*'|\S+/g) || []).map((a) => a.replace(/^["']|["']$/g, ''));
}

function isWindowsBatch(cmd) {
  if (/\.(cmd|bat)$/i.test(cmd)) return true;
  if (/[\\/]/.test(cmd) || path.extname(cmd)) return false;
  const exts = (process.env.PATHEXT || '.COM;.EXE;.BAT;.CMD').split(';').filter(Boolean);
  for (const dir of (process.env.PATH || '').split(';').filter(Boolean)) {
    for (const ext of exts) {
      if (fs.existsSync(path.join(dir, `${cmd}${ext}`))) return /^\.(cmd|bat)$/i.test(ext);
    }
  }
  return false;
}

module.exports = { makeRunner, anthropicRunner, commandRunner, PRESETS };
