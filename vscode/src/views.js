'use strict';
// The RED sidebar: learning paths with progress, and the notes in the open file.

const vscode = require('vscode');

class PathsView {
  constructor(state) {
    this.state = state;
    this.emitter = new vscode.EventEmitter();
    this.onDidChangeTreeData = this.emitter.event;
    state.onDidChange(() => this.emitter.fire());
  }

  getChildren(element) {
    if (!element) {
      const paths = [];
      const seen = new Set();
      for (const p of this.state.projects()) {
        for (const n of p.notes) if (n.kinds.includes('path') && !seen.has(n.key)) (seen.add(n.key), paths.push(n));
      }
      return paths.map((n) => ({ note: n, path: true }));
    }
    const file = element.note.project.files.get(element.note.file);
    return file.notes.filter((n) => n.kinds.includes('step')).map((n) => ({ note: n }));
  }

  getTreeItem({ note, path }) {
    const title = (/\*\*(.+?)\*\*/.exec(note.parts.main) || [null, note.id.replace(/-/g, ' ')])[1];
    const item = new vscode.TreeItem(title, path ? vscode.TreeItemCollapsibleState.Expanded : vscode.TreeItemCollapsibleState.None);
    item.command = { command: 'red.showNote', title: 'Open', arguments: [{ key: note.key, follow: !path }] };
    if (path) {
      const steps = note.project.files.get(note.file).notes.filter((n) => n.kinds.includes('step'));
      const done = steps.filter((s) => this.state.learner(note.project).data.steps[s.key]).length;
      item.description = `${note.project.name} · ${done}/${steps.length}`;
      item.iconPath = new vscode.ThemeIcon('milestone');
    } else {
      const done = this.state.learner(note.project).data.steps[note.key];
      item.iconPath = new vscode.ThemeIcon(done ? 'pass-filled' : 'circle-large-outline');
    }
    item.tooltip = note.key;
    return item;
  }
}

class FileNotesView {
  constructor(state) {
    this.state = state;
    this.emitter = new vscode.EventEmitter();
    this.onDidChangeTreeData = this.emitter.event;
    state.onDidChange(() => this.emitter.fire());
    vscode.window.onDidChangeActiveTextEditor(() => this.emitter.fire());
  }

  getChildren(element) {
    if (element) return [];
    const editor = vscode.window.activeTextEditor;
    if (!editor) return [];
    return this.state.notesIn(editor.document);
  }

  getTreeItem(entry) {
    const { note, range, status } = entry;
    const item = new vscode.TreeItem(note.id.replace(/-/g, ' '));
    item.description = `${range && !entry.whole ? `${range.start.line + 1}–${range.end.line + 1}  ` : ''}${note.kinds.join(' ')}`;
    item.iconPath = new vscode.ThemeIcon(status && !['ok', 'moved'].includes(status) ? 'warning' : entry.whole ? 'book' : 'note');
    item.command = { command: 'red.showNote', title: 'Open', arguments: [{ key: note.key, reveal: true }] };
    return item;
  }
}

module.exports = { PathsView, FileNotesView };
