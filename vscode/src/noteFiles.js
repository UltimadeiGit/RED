'use strict';
// Note files (`x.rs.red`) stay out of the way: package.json hides those that sit
// beside their source file, and the source file wears an R in the explorer instead.

const vscode = require('vscode');

const notesFileOf = (uri) => uri.with({ path: `${uri.path}.red` });

async function isFile(uri) {
  try {
    return !!((await vscode.workspace.fs.stat(uri)).type & vscode.FileType.File);
  } catch {
    return false;
  }
}

class NoteBadges {
  constructor() {
    this.changed = new vscode.EventEmitter();
    this.onDidChangeFileDecorations = this.changed.event;
  }

  // A note file has come or gone: look again at the file it is about.
  refresh(redUri) {
    if (redUri.path.endsWith('.red')) this.changed.fire(redUri.with({ path: redUri.path.slice(0, -'.red'.length) }));
  }

  async provideFileDecoration(uri) {
    if (uri.scheme !== 'file' || !await isFile(notesFileOf(uri)) || !await isFile(uri)) return undefined;
    return new vscode.FileDecoration('R', 'Has RED notes');
  }
}

module.exports = { NoteBadges, notesFileOf, isFile };
