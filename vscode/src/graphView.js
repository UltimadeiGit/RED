'use strict';
// The concept graph: every note, and how they link, to see the shape of what
// there is to learn and to wander through it.

const vscode = require('vscode');
const fs = require('fs');
const path = require('path');
const { html } = require('./render');

// How strongly each kind of link says two notes belong together. When two notes
// are linked more than once, the strongest relation is the one shown.
const ROLE_RANK = { needs: 5, concepts: 4, ask: 3, visit: 3, about: 3, demo: 2, see: 2, next: 2, body: 1 };

function groupOf(note) {
  const k = note.kinds;
  if (k.includes('concept')) return 'concept';
  if (k.includes('activity')) return 'activity';
  if (k.includes('demo')) return 'demo';
  if (k.includes('path') || k.includes('step')) return 'path';
  return 'code';
}

function titleOf(note) {
  const bold = (note.kinds.includes('step') || note.kinds.includes('path')) && /\*\*(.+?)\*\*/.exec(note.parts.main);
  if (bold) return bold[1].replace(/\.$/, '');
  const words = note.id.replace(/-/g, ' ');
  if (!note.source || note.id === 'file') return note.source ? note.source.split('/').pop() : words;
  return `${note.source.split('/').pop()} › ${words}`;
}

function summaryOf(note) {
  const text = note.parts.main.replace(/\[\[([^\]|]+)(?:\|([^\]]+))?\]\]/g, (_, t, l) => l || t.split(/[:#]/).pop())
    .replace(/[*_`]/g, '').replace(/\s+/g, ' ').trim();
  const m = /^(.{20,260}?[.!?])(\s|$)/.exec(text);
  return m ? m[1] : text.slice(0, 260);
}

function buildGraph(state) {
  const projects = state.projects().filter((p) => !fs.existsSync(path.join(p.root, '.red-sandbox.json')));
  const nodes = [];
  const seenKeys = new Set();
  for (const p of projects) {
    const learner = state.learner(p);
    for (const n of p.notes) {
      if (seenKeys.has(n.key)) continue;
      seenKeys.add(n.key);
      const activity = n.kinds.includes('activity') ? learner.activity(n.key).status : null;
      nodes.push({
        key: n.key, project: p.name, group: groupOf(n), kinds: n.kinds, title: titleOf(n), summary: summaryOf(n),
        file: n.source || n.file, seen: learner.data.seen[n.key] || 0, activity, done: Boolean(learner.data.steps[n.key]),
      });
    }
  }
  const edges = new Map();
  for (const p of projects) {
    for (const n of p.notes) {
      for (const link of n.links) {
        const r = p.resolve(link.target, n);
        if (!r.note || r.note === n || !seenKeys.has(r.note.key)) continue;
        // `needs:` points from a concept to what it needs; draw it as prerequisite -> concept.
        const [a, b] = link.where === 'needs' ? [r.note.key, n.key] : [n.key, r.note.key];
        const id = [a, b].sort().join('|');
        const role = link.where;
        const old = edges.get(id);
        if (!old || (ROLE_RANK[role] || 1) > (ROLE_RANK[old.role] || 1)) edges.set(id, { a, b, role });
      }
    }
  }
  // Every module (RED project) found: those in the opened folders, and any they
  // depend on from outside them.
  const modules = projects.map((p) => ({
    name: p.name,
    title: p.config.title || p.name,
    notes: p.notes.length,
    inWorkspace: Boolean(vscode.workspace.getWorkspaceFolder(vscode.Uri.file(p.root))),
  }));
  return { nodes, edges: [...edges.values()], modules };
}

class GraphView {
  constructor(context, state) {
    this.context = context;
    this.state = state;
    this.panel = null;
    state.onDidChange(() => this.send());
  }

  show(focusKey) {
    if (!this.panel) {
      const media = vscode.Uri.joinPath(this.context.extensionUri, 'media');
      this.panel = vscode.window.createWebviewPanel('red.graph', 'RED: concept graph', vscode.ViewColumn.Active, {
        enableScripts: true, retainContextWhenHidden: true, localResourceRoots: [media],
      });
      this.panel.iconPath = vscode.Uri.joinPath(media, 'red.svg');
      this.panel.onDidDispose(() => (this.panel = null));
      this.ready = false;
      this.panel.webview.onDidReceiveMessage((m) => this.receive(m));
      const nonce = String(Math.random()).slice(2);
      const uri = (f) => this.panel.webview.asWebviewUri(vscode.Uri.joinPath(media, f));
      this.panel.webview.html = `<!DOCTYPE html><html><head><meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src ${this.panel.webview.cspSource} 'unsafe-inline'; script-src 'nonce-${nonce}';">
<link rel="stylesheet" href="${uri('graph.css')}"></head><body>
<header>
  <div class="row"><span class="label">Show</span>
    <button data-preset="concepts" class="on">Concepts</button><button data-preset="code">Concepts + code</button><button data-preset="all">Everything</button>
    <span id="modules"><button id="modulesButton">Modules ▾</button><div id="modulesList"></div></span>
    <input id="search" type="search" placeholder="Find a note…">
  </div>
  <div class="row" id="filters"></div>
  <div class="row"><label><input type="checkbox" id="order"> Arrange in learning order</label>
    <label><input type="checkbox" id="progress" checked> Show my progress</label>
    <button id="fit">Fit</button></div>
</header>
<main><div id="wrap"><canvas id="graph"></canvas></div><aside id="detail"><p class="hint">Click a note to see it and what it's connected to. Double-click to open it. Drag to move things, scroll to zoom.</p><div id="legend"></div></aside></main>
<script nonce="${nonce}" src="${uri('graph.js')}"></script></body></html>`;
    }
    this.panel.reveal(vscode.ViewColumn.Active);
    this.focusKey = focusKey || null;
    this.send();
  }

  log(text) {
    if (!this.output) this.output = vscode.window.createOutputChannel('RED graph');
    this.output.appendLine(text);
  }

  // Nothing is sent until the page says it's ready: a message sent before then is
  // lost, and with it the note the graph should open on.
  send() {
    if (!this.panel || !this.ready) return;
    this.panel.webview.postMessage({ type: 'graph', graph: buildGraph(this.state), focus: this.focusKey });
    this.focusKey = null;
  }

  receive(m) {
    if (m.type === 'ready') {
      this.ready = true;
      return this.send();
    }
    if (m.type === 'log') return this.log(m.text);
    if (m.type === 'open') return vscode.commands.executeCommand('red.showNote', { key: m.key });
    if (m.type === 'goto') return vscode.commands.executeCommand('red.open', { target: m.key, reveal: true });
    if (m.type === 'detail') {
      const note = this.state.ws.note(m.key);
      if (note) this.panel.webview.postMessage({ type: 'detail', key: m.key, html: html(note.parts.main, note.key) });
    }
    if (m.type === 'link') return vscode.commands.executeCommand('red.open', { target: m.target, from: m.from });
    return undefined;
  }
}

module.exports = { GraphView, buildGraph };
