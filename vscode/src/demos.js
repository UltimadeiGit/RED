'use strict';
// Launching demos. A demo note's `### config` says which runner to use:
//   graph-stepper  draws a program's graph and drives it with rules (see stepper.js in media)
//   script         runs the program from a script of input and shows the pictures it takes

const vscode = require('vscode');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawn } = require('child_process');
const readline = require('readline');
const { demoConfig, stripFence } = require('./panel');
const { sandboxDir, sandboxEnv, HOME } = require('../../core/sandbox');

class Launcher {
  constructor(context, state) {
    this.context = context;
    this.state = state;
    this.open = new Map();
  }

  // `sandboxFor`: an activity note whose sandbox to run in, if it has one.
  async launch(note, { sandboxFor } = {}) {
    if (!vscode.workspace.isTrusted) throw new Error('Demos run code from the project, so they need a trusted workspace.');
    const config = demoConfig(note);
    if (!config) throw new Error(`${note.key} has no ### config`);
    let where = { cwd: path.resolve(note.project.root, config.cwd || '.'), command: config.command, env: process.env, label: '' };
    if (sandboxFor) {
      const dir = sandboxDir(sandboxFor.project, sandboxFor.id);
      if (fs.existsSync(dir) && config.sandboxCommand) {
        where = { cwd: dir, command: config.sandboxCommand, env: sandboxEnv(sandboxFor.project), label: ` (your sandbox: ${sandboxFor.id})` };
      }
    }
    if (config.runner === 'graph-stepper') return this.stepper(note, config, where);
    if (config.runner === 'script') return this.script(note, config, where);
    throw new Error(`no demo runner '${config.runner}'`);
  }

  webview(id, title, roots) {
    const media = vscode.Uri.joinPath(this.context.extensionUri, 'media');
    const panel = vscode.window.createWebviewPanel(id, title, vscode.ViewColumn.Active, {
      enableScripts: true, retainContextWhenHidden: true, localResourceRoots: [media, ...roots],
    });
    panel.iconPath = vscode.Uri.joinPath(media, 'red.svg');
    return panel;
  }

  page(panel, script, body) {
    const nonce = String(Math.random()).slice(2);
    const uri = (f) => panel.webview.asWebviewUri(vscode.Uri.joinPath(this.context.extensionUri, 'media', f));
    panel.webview.html = `<!DOCTYPE html><html><head><meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src ${panel.webview.cspSource} data:; style-src ${panel.webview.cspSource} 'unsafe-inline'; script-src 'nonce-${nonce}';">
<link rel="stylesheet" href="${uri('demo.css')}"></head><body>${body}<script nonce="${nonce}" src="${uri(script)}"></script></body></html>`;
  }

  stepper(note, config, where) {
    const panel = this.webview('red.stepper', `${note.id}${where.label}`, []);
    this.page(panel, 'stepper.js', `<div id="bar"></div><div id="status">Starting… the first run builds the program, which can take a minute.</div>
<div id="main"><canvas id="view"></canvas><div id="side"><div id="legend"></div><div id="info"></div><h3>Rules fired</h3><ol id="history"></ol></div></div>
<form id="command"><input id="line" placeholder="A command, e.g. find Rule a b · apply Rule n12 · undo"><button>Run</button></form><pre id="log"></pre>`);
    const [cmd, ...args] = where.command;
    const child = spawn(cmd, args, { cwd: where.cwd, env: where.env, shell: process.platform === 'win32' });
    const waiting = [];
    const lines = readline.createInterface({ input: child.stdout });
    lines.on('line', (l) => {
      const done = waiting.shift();
      if (done) done(JSON.parse(l));
    });
    child.stderr.on('data', (d) => panel.webview.postMessage({ type: 'log', text: String(d) }));
    child.on('error', (e) => panel.webview.postMessage({ type: 'status', text: `Could not start ${cmd}: ${e.message}` }));
    child.on('close', (code) => panel.webview.postMessage({ type: 'status', text: `The program stopped (code ${code}).` }));
    panel.onDidDispose(() => child.kill());
    const send = (line) => new Promise((done) => {
      waiting.push(done);
      child.stdin.write(`${line}\n`);
    });
    const refresh = async (changed) => {
      const state = await send('state');
      const history = await send('history');
      panel.webview.postMessage({ type: 'state', state, changed: changed || [], history: history.history || [] });
    };
    panel.webview.onDidReceiveMessage(async (m) => {
      try {
        if (m.type === 'ready') {
          panel.webview.postMessage({ type: 'config', config, title: note.id });
          await refresh();
          panel.webview.postMessage({ type: 'status', text: '' });
          return;
        }
        if (m.type === 'run') {
          const changed = new Set();
          let last;
          for (let i = 0; i < (m.repeat || 1); i++) {
            last = await send(m.line);
            if (last.error) break;
            (last.changed || []).forEach((c) => changed.add(c));
          }
          if (last.matches) {
            panel.webview.postMessage({ type: 'matches', matches: last.matches, arrows: m.arrows, line: m.line });
            return;
          }
          if (last.error) panel.webview.postMessage({ type: 'status', text: last.error });
          else panel.webview.postMessage({ type: 'status', text: describe(m.line, last, m.repeat) });
          await refresh([...changed]);
        }
      } catch (e) {
        panel.webview.postMessage({ type: 'status', text: e.message });
      }
    });
  }

  script(note, config, where) {
    const out = path.join(HOME, 'demo-out', note.project.name, note.id);
    fs.mkdirSync(out, { recursive: true });
    // How long a tick is depends on the program, so its demo has to say.
    const rate = Number(config.ticksPerSecond) > 0 ? ` (${Number(config.ticksPerSecond)} a second)` : '';
    const panel = this.webview('red.script', `${note.id}${where.label}`, [vscode.Uri.file(out)]);
    this.page(panel, 'script.js', `<div id="top"><button id="run">Run the script</button> <span id="status"></span></div>
<div id="main"><div><h3>Script</h3><textarea id="script" spellcheck="false"></textarea><p class="hint">One instruction per line, starting with the tick${rate}. Edit it and run again.</p></div>
<div><h3>Pictures</h3><div id="shots"></div></div></div><pre id="log"></pre>`);
    panel.webview.onDidReceiveMessage((m) => {
      if (m.type === 'ready') {
        panel.webview.postMessage({ type: 'script', text: stripFence(note.parts.script || '') });
      }
      if (m.type === 'run') {
        for (const f of fs.readdirSync(out)) fs.rmSync(path.join(out, f), { force: true, recursive: true });
        const scriptFile = path.join(os.tmpdir(), `red-${note.id}-${process.pid}.script`);
        fs.writeFileSync(scriptFile, m.text.replace(/\r\n/g, '\n'));
        const [cmd, ...args] = where.command.map((a) => a.replace('{script}', scriptFile).replace('{out}', out));
        panel.webview.postMessage({ type: 'status', text: 'Running… (the first run builds the program)' });
        const child = spawn(cmd, args, { cwd: where.cwd, env: where.env, shell: process.platform === 'win32' });
        const log = (d) => panel.webview.postMessage({ type: 'log', text: String(d) });
        child.stdout.on('data', log);
        child.stderr.on('data', log);
        child.on('error', (e) => panel.webview.postMessage({ type: 'status', text: `Could not start ${cmd}: ${e.message}` }));
        child.on('close', (code) => {
          const shots = fs.readdirSync(out).filter((f) => /\.png$/i.test(f)).sort()
            .map((f) => ({ name: f, src: panel.webview.asWebviewUri(vscode.Uri.file(path.join(out, f))).toString() + `?t=${Date.now()}` }));
          panel.webview.postMessage({ type: 'shots', shots, status: code === 0 ? `Done: ${shots.length} picture(s).` : `Stopped with code ${code}.` });
        });
      }
    });
  }
}

function describe(line, result, repeat) {
  const times = repeat > 1 ? ` ×${repeat}` : '';
  if ('applied' in result) return `${line}${times}: ${result.applied ? `applied, ${result.changed.length} node(s) changed` : 'no match'}`;
  if ('undone' in result) return result.undone ? 'Undone.' : 'Nothing to undo.';
  return line;
}

module.exports = { Launcher };
