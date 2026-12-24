'use strict';
// Everything the extension knows: the RED projects in the workspace, where each
// note's code is in the editor right now, and the learner's record.

const vscode = require('vscode');
const fs = require('fs');
const path = require('path');
const { Workspace, toPosix } = require('../../core/project');
const { check, anchorState } = require('../../core/check');
const { resolve: resolveAnchor } = require('../../core/anchor');
const { Learner } = require('../../core/learner');

class RedState {
  constructor() {
    this.changed = new vscode.EventEmitter();
    this.onDidChange = this.changed.event;
    this.learners = new Map();
    this.ws = new Workspace();
    this.roots = [];
  }

  async load() {
    const found = await vscode.workspace.findFiles('**/red.toml', '{**/node_modules/**,**/target/**}');
    this.ws = new Workspace();
    this.roots = [];
    for (const uri of found) {
      const folder = vscode.workspace.getWorkspaceFolder(uri);
      if (folder && Workspace.isNested(path.dirname(uri.fsPath), folder.uri.fsPath)) continue;
      try {
        this.ws.load(path.dirname(uri.fsPath));
        this.roots.push(path.dirname(uri.fsPath));
      } catch (e) {
        vscode.window.showWarningMessage(`RED: cannot read ${uri.fsPath}: ${e.message}`);
      }
    }
    this.changed.fire();
  }

  projects() {
    return [...this.ws.projects.values()];
  }

  projectFor(file) {
    const root = Workspace.findRoot(file);
    if (!root) return null;
    if (!this.ws.projects.has(root)) {
      try {
        this.ws.load(root);
      } catch {
        return null;
      }
    }
    return this.ws.projects.get(root);
  }

  learner(project) {
    if (!this.learners.has(project.name)) this.learners.set(project.name, new Learner(project.name));
    return this.learners.get(project.name);
  }

  // The notes on a document, each with where its code is in the document's
  // current text, saved or not.
  notesIn(document) {
    const project = this.projectFor(document.uri.fsPath);
    if (!project) return [];
    const rel = toPosix(path.relative(project.root, document.uri.fsPath));
    const text = document.getText();
    return project.notesOn(rel).map((note) => {
      if (!note.anchor) return { note, range: null, status: null };
      const st = resolveAnchor(note.anchor, text);
      if (!st.start) return { note, range: null, status: st.status };
      const end = Math.min(st.end, document.lineCount) - 1;
      const range = new vscode.Range(st.start - 1, 0, end, document.lineAt(end).text.length);
      return { note, range, status: st.status, whole: note.anchor.whole };
    });
  }

  notesAt(document, position) {
    return this.notesIn(document)
      .filter((n) => n.range && !n.whole && n.range.contains(position))
      .sort((a, b) => (a.range.end.line - a.range.start.line) - (b.range.end.line - b.range.start.line));
  }

  // Finds what a link points at, from a note (or from nowhere, for keys).
  resolve(target, fromKey) {
    const from = fromKey ? this.ws.note(fromKey) : null;
    if (from) return from.project.resolve(target, from);
    const note = this.ws.note(target);
    if (note) return { note };
    let absent = null;
    for (const p of this.projects()) {
      const r = p.resolve(target, { file: null });
      if (r.absent) absent = r;
      else if (!r.error) return r;
    }
    return absent || { error: `cannot find ${target}` };
  }

  // Where a note's code is now, as a location to open.
  location(note) {
    if (!note.source) return null;
    const file = path.join(note.project.root, note.source);
    const st = note.anchor && !note.anchor.whole ? anchorState(note) : null;
    const line = st && st.start ? st.start - 1 : 0;
    const end = st && st.end ? st.end - 1 : line;
    return { uri: vscode.Uri.file(file), range: new vscode.Range(line, 0, end, 0) };
  }

  checkAll() {
    const seen = new Set();
    const issues = [];
    // Sandboxes are for changing freely, so their drift is not a problem.
    for (const p of this.projects().filter((x) => !fs.existsSync(path.join(x.root, '.red-sandbox.json')))) {
      for (const i of check(p)) {
        const k = `${i.project}|${i.file}|${i.line}|${i.code}|${i.message}`;
        if (!seen.has(k)) (seen.add(k), issues.push(i));
      }
    }
    return issues;
  }
}

module.exports = { RedState };
