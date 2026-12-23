'use strict';
// The RED panel: one note at a time (a code note, a concept, an activity, a path
// step or a demo), with the tutor below it.

const vscode = require('vscode');
const path = require('path');
const fs = require('fs');
const { spawn } = require('child_process');
const { html, kindsLine, labelFor } = require('./render');
const { buildContext } = require('../../core/context');
const { ask, firstTurn } = require('../../core/tutor');
const { makeSandbox, sandboxDir, sandboxEnv } = require('../../core/sandbox');
const { diffProject } = require('./diff');

class Panel {
  constructor(context, state, launcher) {
    this.context = context;
    this.state = state;
    this.launcher = launcher;
    this.panel = null;
    this.noteKey = null;
    this.chat = null; // { subject, turns, system, context, shown: [] }
    this.checkOutput = new Map(); // activity key -> { passed, text }
    this.output = vscode.window.createOutputChannel('RED');
  }

  ensure() {
    if (this.panel) {
      this.panel.reveal(this.panel.viewColumn || vscode.ViewColumn.Beside, true);
      return;
    }
    const media = vscode.Uri.joinPath(this.context.extensionUri, 'media');
    this.panel = vscode.window.createWebviewPanel('red.panel', 'RED', { viewColumn: vscode.ViewColumn.Beside, preserveFocus: true }, {
      enableScripts: true, retainContextWhenHidden: true, localResourceRoots: [media],
    });
    this.panel.iconPath = vscode.Uri.joinPath(media, 'red.svg');
    this.panel.onDidDispose(() => (this.panel = null));
    this.panel.webview.onDidReceiveMessage((m) => this.receive(m).catch((e) => this.error(e)));
    const nonce = String(Math.random()).slice(2);
    const css = this.panel.webview.asWebviewUri(vscode.Uri.joinPath(media, 'panel.css'));
    const js = this.panel.webview.asWebviewUri(vscode.Uri.joinPath(media, 'panel.js'));
    this.panel.webview.html = `<!DOCTYPE html><html><head><meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src ${this.panel.webview.cspSource} data:; style-src ${this.panel.webview.cspSource}; script-src 'nonce-${nonce}';">
<link rel="stylesheet" href="${css}"></head><body>
<main id="note"><p class="empty">Hover over annotated code, open a path in the RED sidebar, or press <kbd>Ctrl+Alt+T</kbd> to ask the tutor about the code at your cursor.</p></main>
<section id="tutor"><h2>Tutor</h2><div id="subject"></div><div id="chat"></div>
<form id="ask"><textarea id="question" rows="3" placeholder="Ask about this…  (Enter sends, Shift+Enter for a new line)"></textarea><button type="submit">Ask</button></form></section>
<script nonce="${nonce}" src="${js}"></script></body></html>`;
  }

  error(e) {
    this.post({ type: 'error', text: e.message || String(e) });
    this.output.appendLine(`error: ${e.stack || e}`);
  }

  post(message) {
    if (this.panel) this.panel.webview.postMessage(message);
  }

  // --- notes ------------------------------------------------------------------

  show(key) {
    const note = this.state.ws.note(key);
    if (!note) throw new Error(`no note ${key}`);
    this.ensure();
    this.noteKey = key;
    this.state.learner(note.project).see(key);
    this.post({ type: 'note', html: this.renderNote(note) });
  }

  refresh() {
    if (this.noteKey && this.panel) {
      const note = this.state.ws.note(this.noteKey);
      if (note) this.post({ type: 'note', html: this.renderNote(note) });
    }
  }

  renderNote(note) {
    const learner = this.state.learner(note.project);
    const parts = [];
    const where = note.source ? `${note.project.name}/${note.source}` : `${note.project.name}/${note.file}`;
    const bold = (note.kinds.includes('step') || note.kinds.includes('path')) && /\*\*(.+?)\*\*/.exec(note.parts.main);
    const title = bold ? bold[1].replace(/^\d+\.\s*/, '').replace(/\.$/, '') : note.id.replace(/-/g, ' ');
    parts.push(`<header><div class="where">${esc(where)}</div><h1>${esc(title)}</h1><div class="kinds">${esc(kindsLine(note))}</div></header>`);
    const buttons = [];
    if (note.source) buttons.push(button('goto', 'Go to the code', { key: note.key }));
    buttons.push(button('tutorAbout', 'Ask the tutor about this', { key: note.key }));
    buttons.push(button('graph', 'Show in the graph', { key: note.key }));
    parts.push(`<nav>${buttons.join('')}</nav>`);

    if (note.kinds.includes('activity')) parts.push(this.renderActivity(note, learner));
    else if (note.kinds.includes('demo')) parts.push(this.renderDemo(note));
    else {
      parts.push(`<article>${html(note.parts.main, note.key)}</article>`);
      if (note.parts.deeper) parts.push(`<details><summary>Deeper</summary>${html(note.parts.deeper, note.key)}</details>`);
    }
    if (note.kinds.includes('step')) parts.push(this.renderStep(note, learner));
    if (note.kinds.includes('path')) parts.push(this.renderPath(note, learner));
    if (note.meta.ask && !note.kinds.includes('activity')) {
      const r = note.project.resolve(note.meta.ask, note);
      if (r.note) {
        const done = learner.hasAttempted(r.note.key);
        parts.push(`<aside class="ask">${done ? '✓' : '🔮'} Activity: <a href="${redHref(r.note.key)}">${esc(labelFor(note.meta.ask))}</a>${done ? '' : ' (try it before reading on)'}</aside>`);
      }
    }
    if (note.concepts.length) {
      parts.push(`<aside class="concepts">Concepts: ${note.concepts.map((c) => `<a href="${redHref(`concept:${c}`, note.key)}">${esc(c.replace(/-/g, ' '))}</a>`).join(', ')}</aside>`);
    }
    const back = this.backlinks(note);
    if (back.length) {
      parts.push(`<aside class="backlinks">Linked from: ${back.slice(0, 12).map((n) => `<a href="${redHref(n.key)}">${esc(labelFor(n.key.replace(/^[^:]+:/, '').replace('.red#', '#')))}</a>`).join(', ')}${back.length > 12 ? '…' : ''}</aside>`);
    }
    return parts.join('\n');
  }

  backlinks(note) {
    const out = [];
    for (const p of this.state.projects()) {
      for (const n of p.notes) {
        if (n === note) continue;
        if (n.links.some((l) => p.resolve(l.target, n).note === note)) out.push(n);
      }
    }
    return out;
  }

  renderStep(note, learner) {
    const done = Boolean(learner.data.steps[note.key]);
    const buttons = [];
    if (note.meta.visit) buttons.push(button('open', 'Go there', { target: note.meta.visit.replace(/^\[\[|\]\]$/g, ''), from: note.key }));
    if (note.meta.demo) buttons.push(button('open', 'Open the demo', { target: note.meta.demo.replace(/^\[\[|\]\]$/g, ''), from: note.key }));
    buttons.push(button('stepDone', done ? '✓ Done (undo)' : 'Mark this step done', { key: note.key, done: !done }));
    const file = note.project.files.get(note.file);
    const steps = file.notes.filter((n) => n.kinds.includes('step'));
    const i = steps.indexOf(note);
    if (i + 1 < steps.length) buttons.push(button('show', 'Next step →', { key: steps[i + 1].key }));
    return `<nav class="step">${buttons.join('')}</nav>`;
  }

  renderPath(note, learner) {
    const steps = note.project.files.get(note.file).notes.filter((n) => n.kinds.includes('step'));
    const items = steps.map((s) => {
      const done = learner.data.steps[s.key];
      const title = (/\*\*(.+?)\*\*/.exec(s.parts.main) || [null, s.id])[1];
      return `<li class="${done ? 'done' : ''}"><a href="${redHref(s.key)}">${esc(title)}</a></li>`;
    });
    return `<ol class="path">${items.join('')}</ol>`;
  }

  renderDemo(note) {
    const config = demoConfig(note);
    const out = [`<article>${html(note.parts.main, note.key)}</article>`];
    out.push(`<nav>${button('launch', 'Launch the demo', { key: note.key })}</nav>`);
    if (config && config.runner === 'script' && note.parts.script) {
      out.push(`<details><summary>The script</summary><pre>${esc(stripFence(note.parts.script))}</pre></details>`);
    }
    return out.join('\n');
  }

  renderActivity(note, learner) {
    const a = learner.activity(note.key);
    const out = [`<article class="task">${html(note.parts.main, note.key)}</article>`];
    const kinds = note.kinds;
    const last = a.attempts[a.attempts.length - 1];
    if (kinds.includes('parsons')) out.push(this.renderParsons(note, a));
    else if (kinds.includes('modify') || kinds.includes('make')) out.push(this.renderSandboxTask(note, a));
    else {
      out.push(`<form class="answer" data-activity="${esc(note.key)}"><label>Your ${kinds.includes('explain') ? 'explanation' : 'prediction'}:</label>
<textarea name="answer" rows="5">${esc(last ? last.text : '')}</textarea>
<div>${button('submitAnswer', last ? 'Update my answer' : 'Commit to this answer', { key: note.key })}${last ? button('compare', 'Ask the tutor to compare', { key: note.key }) : ''}</div></form>`);
    }
    if (note.parts.hints) out.push(`<details><summary>Hints</summary>${html(note.parts.hints, note.key)}</details>`);
    if (note.meta.demo) out.push(`<nav>${button('open', 'Open the demo', { target: note.meta.demo.replace(/^\[\[|\]\]$/g, ''), from: note.key, sandbox: kinds.includes('modify') || kinds.includes('make') })}</nav>`);
    if (note.parts.answer) {
      if (learner.hasAttempted(note.key)) out.push(`<details open><summary>Answer</summary>${html(note.parts.answer, note.key)}</details>`);
      else out.push(`<p class="locked">The answer opens once you've committed to yours. ${button('reveal', 'Show it anyway', { key: note.key })}</p>`);
    }
    return out.join('\n');
  }

  renderParsons(note, a) {
    const { lines } = parsonsLines(note);
    const order = shuffle(lines.map((_, i) => i), note.key);
    const items = order.map((i) => `<li data-line="${i}"><code>${esc(lines[i].text)}</code><span class="tools"><button data-move="-1">↑</button><button data-move="1">↓</button><button data-drop>✕</button></span></li>`);
    const solved = a.status === 'passed';
    return `<div class="parsons" data-activity="${esc(note.key)}"><p>Order the lines; remove (✕) any that don't belong.</p><ol>${items.join('')}</ol>
<div>${button('parsons', 'Check my order', { key: note.key })}</div>${solved ? '<p class="pass">✓ Solved.</p>' : ''}</div>`;
  }

  renderSandboxTask(note, a) {
    const dir = sandboxDir(note.project, note.id);
    const exists = fs.existsSync(dir);
    const result = this.checkOutput.get(note.key);
    const check = stripFence(note.parts.check || '').trim();
    const buttons = [button('sandbox', exists ? 'Open my sandbox' : 'Make a sandbox to work in', { key: note.key })];
    if (exists && check && check !== 'tutor') buttons.push(button('runCheck', 'Check my work', { key: note.key }));
    if (exists) buttons.push(button('review', 'Ask the tutor to review my changes', { key: note.key }));
    if (exists) buttons.push(button('resetSandbox', 'Start again', { key: note.key }));
    const out = [`<nav class="sandbox">${buttons.join('')}</nav>`];
    if (exists) out.push(`<p class="small">Sandbox: <code>${esc(dir)}</code></p>`);
    if (result) out.push(`<pre class="${result.passed ? 'pass' : 'fail'}">${esc(result.text.slice(-3000))}</pre>`);
    if (a.status === 'passed') out.push('<p class="pass">✓ Passed.</p>');
    return out.join('\n');
  }

  // --- messages from the panel ------------------------------------------------------

  async receive(m) {
    const note = m.key ? this.state.ws.note(m.key) : null;
    const learner = note ? this.state.learner(note.project) : null;
    switch (m.type) {
      case 'link':
      case 'open':
        return vscode.commands.executeCommand('red.open', { target: m.target, from: m.from, sandbox: m.sandbox });
      case 'show':
        return this.show(m.key);
      case 'goto':
        return vscode.commands.executeCommand('red.open', { target: m.key, reveal: true });
      case 'submitAnswer':
        if (!m.text || !m.text.trim()) throw new Error('Write your answer first. Any honest guess will do.');
        learner.record(note.key, 'attempted', m.text.trim());
        return this.refresh();
      case 'reveal':
        learner.record(note.key, 'revealed');
        return this.refresh();
      case 'compare': {
        const last = learner.activity(note.key).attempts.slice(-1)[0];
        return this.startChat({ key: note.key }, `Here's my answer to this activity:\n\n${last.text}\n\nHow does it compare with the answer? What did I get right, and what did I miss?`);
      }
      case 'parsons': {
        const { lines } = parsonsLines(note);
        const norm = (s) => s.replace(/\s+/g, '');
        const want = lines.filter((l) => !l.distractor).map((l) => norm(l.text));
        const got = m.order.map((i) => norm(lines[i].text));
        const right = want.length === got.length && want.every((w, i) => w === got[i]);
        const kept = m.order.filter((i) => lines[i].distractor).length;
        learner.record(note.key, right ? 'passed' : 'attempted', m.order.map((i) => lines[i].text.trim()).join('\n'));
        this.post({ type: 'toast', text: right ? 'Right! That is the rule.' : kept ? 'Not yet: a line that doesn\'t belong is still in.' : 'Not yet. Look at what each line needs to exist before it.' });
        return right ? this.refresh() : undefined;
      }
      case 'sandbox':
        return this.openSandbox(note);
      case 'resetSandbox': {
        const ok = await vscode.window.showWarningMessage('Throw away your changes in this sandbox and start again?', { modal: true }, 'Start again');
        if (ok) makeSandbox(note.project, note.id, { fresh: true });
        this.checkOutput.delete(note.key);
        return this.refresh();
      }
      case 'runCheck':
        return this.runCheck(note);
      case 'review': {
        const diff = diffProject(note.project.root, sandboxDir(note.project, note.id));
        return this.startChat({ key: note.key }, `Please review my work on this activity. My changes, against the original:\n\n\`\`\`diff\n${diff || '(no changes yet)'}\n\`\`\``);
      }
      case 'launch':
        return this.launcher.launch(note);
      case 'stepDone':
        learner.completeStep(note.key, m.done);
        this.state.changed.fire();
        return this.refresh();
      case 'graph':
        return vscode.commands.executeCommand('red.showGraph', { key: m.key });
      case 'tutorAbout':
        return this.startChat({ key: m.key });
      case 'ask':
        return this.continueChat(m.text);
      default:
        return undefined;
    }
  }

  // --- sandboxes ------------------------------------------------------------------

  async openSandbox(note) {
    if (!vscode.workspace.isTrusted) throw new Error('Sandboxes build and run code, so they need a trusted workspace.');
    const dir = makeSandbox(note.project, note.id);
    // Files are opened from the sandbox directly. Adding it as a workspace folder
    // would restart the extension host, and lose the panel and the conversation.
    const about = note.meta.about && note.project.resolve(note.meta.about.replace(/^\[\[|\]\]$/g, ''), note);
    if (about && about.note && about.note.source && about.note.project === note.project) {
      const doc = await vscode.workspace.openTextDocument(path.join(dir, about.note.source));
      await vscode.window.showTextDocument(doc, vscode.ViewColumn.One);
    } else {
      vscode.window.showInformationMessage(`RED: your sandbox is at ${dir}`);
    }
    this.refresh();
  }

  runCheck(note) {
    const dir = sandboxDir(note.project, note.id);
    const command = stripFence(note.parts.check || '').trim();
    this.post({ type: 'busy', text: `Running: ${command}` });
    this.output.appendLine(`\n$ ${command}   (in ${dir})`);
    return new Promise((done) => {
      const child = spawn(command, { cwd: dir, shell: true, env: sandboxEnv(note.project) });
      let text = '';
      const take = (d) => {
        text += d;
        this.output.append(String(d));
      };
      child.stdout.on('data', take);
      child.stderr.on('data', take);
      child.on('close', (code) => {
        const passed = code === 0;
        this.checkOutput.set(note.key, { passed, text: `${text}\n${passed ? 'Passed.' : `Not yet (exit code ${code}).`}` });
        if (passed) this.state.learner(note.project).record(note.key, 'passed');
        this.post({ type: 'busy', text: '' });
        this.refresh();
        done();
      });
    });
  }

  // --- the tutor ------------------------------------------------------------------

  // `about`: { key } for a note, or { file, line, selection } for a place in code.
  async startChat(about, question) {
    this.ensure();
    const built = buildContext(this.state.ws, about.key ? { noteKey: about.key } : about);
    const subject = about.key ? labelFor(about.key.replace(/^[^:]+:/, '').replace('.red#', '#'))
      : `${path.basename(about.file)}:${about.line}`;
    this.chat = { subject, project: built.project, system: built.system, context: built.context, turns: [], notes: built.notes };
    this.post({ type: 'chatReset', subject: `About ${subject}  ·  ${built.notes.length} notes in view` });
    if (question) await this.continueChat(question);
    else this.post({ type: 'focusQuestion' });
  }

  async continueChat(text) {
    if (!this.chat) {
      const editor = vscode.window.activeTextEditor;
      if (editor) await this.startChat({ file: editor.document.uri.fsPath, line: editor.selection.active.line + 1 });
      else throw new Error('Open a file, or a note, to ask about.');
    }
    const chat = this.chat;
    chat.turns.push({ role: 'user', content: chat.turns.length ? text : firstTurn(chat.context, text) });
    this.post({ type: 'chatUser', html: html(text, null) });
    this.post({ type: 'chatStart' });
    const cfg = vscode.workspace.getConfiguration('red.tutor');
    const provider = cfg.get('provider');
    const apiKey = provider === 'anthropic'
      ? (await this.context.secrets.get('red.anthropicKey')) || process.env.ANTHROPIC_API_KEY
      : (await this.context.secrets.get('red.openaiKey')) || undefined;
    if (provider === 'anthropic' && !apiKey && !process.env.ANTHROPIC_AUTH_TOKEN) {
      chat.turns.pop();
      throw new Error('The tutor needs an API key: run "RED: Set the tutor\'s API key", or switch red.tutor.provider to a local model.');
    }
    try {
      const reply = await ask({
        provider, apiKey, model: cfg.get('model') || undefined, baseUrl: cfg.get('baseUrl') || undefined,
        system: chat.system, turns: chat.turns,
        onText: (t) => this.post({ type: 'chatDelta', text: t }),
      });
      chat.turns.push({ role: 'assistant', content: reply.text });
      const learner = this.state.learner(chat.project);
      for (const o of reply.observations) learner.observe(o);
      this.post({ type: 'chatDone', html: html(reply.text, null) });
    } catch (e) {
      chat.turns.pop();
      this.post({ type: 'chatDone', html: '' });
      throw e;
    }
  }
}

// --- helpers --------------------------------------------------------------------

function button(action, label, data) {
  return `<button data-action="${action}" data-args="${esc(JSON.stringify(data))}">${esc(label)}</button>`;
}

function redHref(target, from) {
  return `red:${encodeURIComponent(JSON.stringify({ target, from }))}`;
}

function esc(s) {
  return String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

function stripFence(text) {
  return text.replace(/^\s*```[^\n]*\n/, '').replace(/\n```\s*$/, '');
}

function demoConfig(note) {
  if (!note.parts.config) return null;
  return JSON.parse(stripFence(note.parts.config));
}

function parsonsLines(note) {
  const lines = stripFence(note.parts.lines || '').split('\n').filter((l) => l.trim()).map((l) => {
    const distractor = /\/\/!\s*distractor\s*$/.test(l);
    return { text: l.replace(/\s*\/\/!\s*distractor\s*$/, ''), distractor };
  });
  return { lines };
}

// The same shuffle every time for the same activity, and never the answer.
function shuffle(items, seedText) {
  let seed = [...seedText].reduce((h, c) => (h * 31 + c.charCodeAt(0)) >>> 0, 7);
  const rand = () => ((seed = (seed * 1103515245 + 12345) >>> 0) / 2 ** 32);
  const out = items.slice();
  for (let tries = 0; tries < 10; tries++) {
    for (let i = out.length - 1; i > 0; i--) {
      const j = Math.floor(rand() * (i + 1));
      [out[i], out[j]] = [out[j], out[i]];
    }
    if (out.some((v, i) => v !== items[i])) break;
  }
  return out;
}

module.exports = { Panel, demoConfig, stripFence };
