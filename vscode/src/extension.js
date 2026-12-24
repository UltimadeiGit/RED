'use strict';
// RED in VS Code: notes in hovers and lenses, problems when notes drift from the
// code, a panel for notes, activities and the tutor, demos, and learning paths.

const vscode = require('vscode');
const path = require('path');
const { RedState } = require('./state');
const { Panel } = require('./panel');
const { Launcher } = require('./demos');
const { PathsView, FileNotesView } = require('./views');
const { GraphView } = require('./graphView');
const { NoteBadges, notesFileOf, isFile } = require('./noteFiles');
const { hoverNote, hoverPredictFirst, markdownString } = require('./render');
const { fix, ack } = require('../../core/check');
const { ensureProfile } = require('../../core/learner');

const HOVER_COMMANDS = ['red.open', 'red.showNote', 'red.askTutor', 'red.skipActivity'];
const REVIEW = new Set(['changed', 'upstream', 'file-changed']);
const MECHANICAL = new Set(['moved', 'unstamped']);

async function activate(context) {
  const state = new RedState();
  const launcher = new Launcher(context, state);
  const panel = new Panel(context, state, launcher);
  const graphView = new GraphView(context, state);
  const diagnostics = vscode.languages.createDiagnosticCollection('red');
  const sub = (d) => context.subscriptions.push(d);
  sub(diagnostics);

  const refreshDiagnostics = debounce(() => {
    diagnostics.clear();
    const byFile = new Map();
    const put = (file, d) => (byFile.get(file) || byFile.set(file, []).get(file)).push(d);
    for (const issue of state.checkAll()) {
      if (!issue.file) continue;
      const redFile = path.join(issue.root, issue.file);
      const line = Math.max(0, (issue.line || 1) - 1);
      const d = new vscode.Diagnostic(new vscode.Range(line, 0, line, 200), issue.message,
        issue.severity === 'error' ? vscode.DiagnosticSeverity.Error : vscode.DiagnosticSeverity.Warning);
      d.source = 'RED';
      d.code = issue.code;
      d.red = issue;
      put(redFile, d);
      // Say so on the code too, where someone changing it will see it.
      const note = issue.key && state.ws.note(issue.key);
      if (note && note.source && REVIEW.has(issue.code) && note.state && note.state.start) {
        const s = new vscode.Diagnostic(new vscode.Range(note.state.start - 1, 0, note.state.start - 1, 200),
          `RED note '${note.id}' may no longer match this code: ${issue.message}`, vscode.DiagnosticSeverity.Information);
        s.source = 'RED';
        s.code = issue.code;
        s.red = issue;
        put(path.join(note.project.root, note.source), s);
      }
    }
    for (const [file, list] of byFile) diagnostics.set(vscode.Uri.file(file), list);
  }, 400);

  const reload = debounce(async () => {
    await state.load();
    refreshDiagnostics();
    panel.refresh();
  }, 300);

  await state.load();
  refreshDiagnostics();

  // --- what shows in the editor ------------------------------------------------

  sub(vscode.languages.registerHoverProvider({ scheme: 'file' }, {
    provideHover(document, position) {
      const here = state.notesAt(document, position);
      if (!here.length) return undefined;
      const predictFirst = vscode.workspace.getConfiguration('red').get('predictFirst');
      const parts = here.slice(0, 2).map(({ note, status }) => {
        const learner = state.learner(note.project);
        if (predictFirst && note.meta.ask) {
          const r = note.project.resolve(note.meta.ask, note);
          if (r.note && r.note.kinds.includes('predict') && !learner.hasAttempted(r.note.key)) {
            return hoverPredictFirst(note, r.note);
          }
        }
        return hoverNote(note, { status });
      });
      return new vscode.Hover(parts.map((p) => markdownString(p, HOVER_COMMANDS)), here[0].range);
    },
  }));

  const lensChanged = new vscode.EventEmitter();
  state.onDidChange(() => lensChanged.fire());
  sub(vscode.languages.registerCodeLensProvider({ scheme: 'file' }, {
    onDidChangeCodeLenses: lensChanged.event,
    provideCodeLenses(document) {
      if (!vscode.workspace.getConfiguration('red').get('codeLens')) return [];
      const notes = state.notesIn(document).filter((n) => n.range);
      const lenses = [];
      const whole = notes.filter((n) => n.whole);
      if (whole.length) {
        lenses.push(new vscode.CodeLens(new vscode.Range(0, 0, 0, 0), {
          title: `RED: ${notes.length} note${notes.length === 1 ? '' : 's'} on this file`, command: 'red.showNote', arguments: [{ key: whole[0].note.key }],
        }));
      }
      for (const { note, range, status } of notes.filter((n) => !n.whole)) {
        const stale = status && !['ok', 'moved', 'new'].includes(status);
        lenses.push(new vscode.CodeLens(new vscode.Range(range.start, range.start), {
          title: `${stale ? '⚠ ' : ''}RED: ${note.id.replace(/-/g, ' ')}`, tooltip: note.kinds.join(' '),
          command: 'red.showNote', arguments: [{ key: note.key }],
        }));
      }
      return lenses;
    },
  }));

  sub(vscode.languages.registerCodeActionsProvider({ scheme: 'file' }, {
    provideCodeActions(document, range, ctx) {
      const actions = [];
      for (const d of ctx.diagnostics.filter((x) => x.source === 'RED' && x.red)) {
        if (REVIEW.has(d.code) && d.red.key) {
          const a = new vscode.CodeAction(`Mark RED note '${d.red.key.split('#')[1]}' as reviewed`, vscode.CodeActionKind.QuickFix);
          a.command = { command: 'red.ack', title: 'Mark as reviewed', arguments: [{ key: d.red.key }] };
          a.diagnostics = [d];
          actions.push(a);
          const show = new vscode.CodeAction('Open the note to review it', vscode.CodeActionKind.QuickFix);
          show.command = { command: 'red.showNote', title: 'Open', arguments: [{ key: d.red.key }] };
          actions.push(show);
        }
        if (MECHANICAL.has(d.code)) {
          const a = new vscode.CodeAction('Update moved RED notes (red fix)', vscode.CodeActionKind.QuickFix);
          a.command = { command: 'red.fix', title: 'Fix' };
          a.diagnostics = [d];
          a.isPreferred = true;
          actions.push(a);
        }
      }
      return actions;
    },
  }));

  sub(vscode.window.registerTreeDataProvider('red.paths', new PathsView(state)));
  sub(vscode.window.registerTreeDataProvider('red.fileNotes', new FileNotesView(state)));

  // Notes and manifests reload when edited; code changes re-check the notes on it.
  const watcher = vscode.workspace.createFileSystemWatcher('**/{*.red,red.toml}');
  sub(watcher);
  watcher.onDidChange(reload);
  watcher.onDidCreate(reload);
  watcher.onDidDelete(reload);

  const badges = new NoteBadges();
  sub(vscode.window.registerFileDecorationProvider(badges));
  watcher.onDidCreate((uri) => badges.refresh(uri));
  watcher.onDidDelete((uri) => badges.refresh(uri));
  sub(vscode.workspace.onDidSaveTextDocument((doc) => {
    if (!doc.fileName.endsWith('.red') && state.projectFor(doc.fileName)) refreshDiagnostics();
  }));
  sub(vscode.workspace.onDidChangeTextDocument(debounce(() => lensChanged.fire(), 500)));

  // --- commands --------------------------------------------------------------------

  const command = (name, fn) => sub(vscode.commands.registerCommand(name, async (...args) => {
    try {
      return await fn(...args);
    } catch (e) {
      vscode.window.showErrorMessage(`RED: ${e.message}`);
      return undefined;
    }
  }));

  command('red.open', async ({ target, from, reveal, sandbox } = {}) => {
    const r = state.resolve(target, from);
    if (r.error) throw new Error(r.error);
    if (r.absent) {
      vscode.window.showInformationMessage(`RED: this leads to '${r.absent}', an example that isn't loaded here. Open the repository it belongs to, to see it.`);
      return;
    }
    if (r.source) {
      const doc = await vscode.workspace.openTextDocument(path.join(r.project.root, r.source));
      const line = new vscode.Range(r.start - 1, 0, r.end - 1, 0);
      await vscode.window.showTextDocument(doc, { viewColumn: vscode.ViewColumn.One, selection: line });
      return;
    }
    const note = r.note;
    const fromNote = from && state.ws.note(from);
    // Demos open straight away when reached from a step or an activity.
    if (note.kinds.includes('demo') && fromNote && (fromNote.kinds.includes('activity') || fromNote.kinds.includes('step'))) {
      await launcher.launch(note, { sandboxFor: sandbox ? fromNote : null });
      return;
    }
    const where = state.location(note);
    if (where && !note.anchor?.whole) {
      await vscode.window.showTextDocument(where.uri, { viewColumn: vscode.ViewColumn.One, selection: where.range });
      if (reveal || panel.panel) panel.show(note.key);
      return;
    }
    if (where && note.anchor?.whole) {
      await vscode.window.showTextDocument(where.uri, { viewColumn: vscode.ViewColumn.One, preview: true });
    }
    panel.show(note.key);
  });

  command('red.showNote', async ({ key, reveal } = {}) => {
    panel.show(key);
    const note = state.ws.note(key);
    if (reveal && note && state.location(note)) {
      const where = state.location(note);
      await vscode.window.showTextDocument(where.uri, { viewColumn: vscode.ViewColumn.One, selection: where.range, preserveFocus: true });
    }
  });

  command('red.skipActivity', ({ activity, then } = {}) => {
    const note = state.ws.note(activity);
    state.learner(note.project).record(activity, 'skipped');
    panel.show(then);
  });

  command('red.showNotesHere', () => {
    const editor = vscode.window.activeTextEditor;
    if (!editor) return;
    const here = state.notesAt(editor.document, editor.selection.active);
    const all = state.notesIn(editor.document);
    const pick = here[0] || all.find((n) => n.whole) || all[0];
    if (!pick) throw new Error('There are no RED notes on this file.');
    panel.show(pick.note.key);
  });

  // The explorer hides these files, so this is the way to one.
  command('red.openNotesFile', async () => {
    const editor = vscode.window.activeTextEditor;
    if (!editor) throw new Error('Open a file first, to open its notes.');
    const uri = notesFileOf(editor.document.uri);
    if (!await isFile(uri)) throw new Error('There is no .red file beside this file.');
    await vscode.window.showTextDocument(uri, { viewColumn: vscode.ViewColumn.Beside });
  });

  command('red.askTutor', async (arg) => {
    if (arg && arg.key) return panel.startChat({ key: arg.key });
    const editor = vscode.window.activeTextEditor;
    if (!editor) throw new Error('Open a file to ask about.');
    const sel = editor.selection;
    return panel.startChat({
      file: editor.document.uri.fsPath, line: sel.active.line + 1,
      selection: sel.isEmpty ? '' : editor.document.getText(sel),
    });
  });

  command('red.openPanel', () => panel.ensure());

  // With a note: show the graph centred on it. From an editor: on the note at the cursor.
  command('red.showGraph', (arg) => {
    let key = arg && arg.key;
    const editor = vscode.window.activeTextEditor;
    if (!key && editor && !(arg instanceof vscode.Uri)) {
      const here = state.notesAt(editor.document, editor.selection.active);
      key = here[0] && here[0].note.key;
    }
    graphView.show(key);
  });

  command('red.check', async () => {
    await state.load();
    const issues = state.checkAll();
    refreshDiagnostics();
    const errors = issues.filter((i) => i.severity === 'error').length;
    vscode.window.showInformationMessage(`RED: ${state.ws.allNotes().length} notes, ${errors} error(s), ${issues.length - errors} warning(s).`);
  });

  command('red.fix', async () => {
    let count = 0;
    for (const p of state.projects()) count += fix(p).length;
    await state.load();
    refreshDiagnostics();
    vscode.window.showInformationMessage(`RED: updated ${count} note(s).`);
  });

  command('red.ack', async ({ key } = {}) => {
    const note = state.ws.note(key);
    if (!note) throw new Error(`no note ${key}`);
    ack(note);
    await state.load();
    refreshDiagnostics();
  });

  command('red.editProfile', async () => {
    const doc = await vscode.workspace.openTextDocument(ensureProfile());
    await vscode.window.showTextDocument(doc);
  });

  command('red.setApiKey', async () => {
    const which = await vscode.window.showQuickPick([
      { label: 'Anthropic (Claude)', id: 'red.anthropicKey' },
      { label: 'OpenAI-compatible server', id: 'red.openaiKey', description: 'only if your server needs a key' },
    ], { title: 'Which key?' });
    if (!which) return;
    const key = await vscode.window.showInputBox({ prompt: `${which.label} API key`, password: true, ignoreFocusOut: true });
    if (key === undefined) return;
    if (key) await context.secrets.store(which.id, key);
    else await context.secrets.delete(which.id);
    vscode.window.showInformationMessage(`RED: ${key ? 'saved' : 'removed'} the ${which.label} key.`);
  });

  command('red.reload', reload);
}

function debounce(fn, ms) {
  let t = null;
  return (...args) => {
    clearTimeout(t);
    t = setTimeout(() => fn(...args), ms);
  };
}

function deactivate() {}

module.exports = { activate, deactivate };
