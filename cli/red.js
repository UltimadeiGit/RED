#!/usr/bin/env node
'use strict';

const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');
const { Workspace } = require('../core/project');
const { check, fix, ack, graph, components } = require('../core/check');

const HELP = `red: Richly Embedded Documentation

  red check [--fix] [--json]   report drift, broken links and islands; fails on errors
  red fix                      update moved anchors and record missing hashes
  red ack TARGET...            mark notes as reviewed against their code as it is now
                               (TARGET: a note key, FILE.red#id, or FILE.red for all of it)
  red graph                    how the notes link up
  red show TARGET              print a note, resolving its links
  red context FILE:LINE [QUESTION]   what the tutor would be given
  red sandbox ACTIVITY         make a copy of the project to work in for an activity
  red generate [DIR]           add RED to a codebase that has none: plan, seed, verify,
                               link, activities, path (see below)
  red review [PROJECT...]      have an agent review what check reports, and correct the
                               notes (see below; docs/CI.md has it run on GitHub)

  --root DIR   the project (default: the nearest red.toml above the current folder)

red generate options
  --runner NAME        who does the work (default claude-code):
                         claude-code  the claude CLI, with its login (e.g. a Claude subscription)
                         anthropic    the Claude API (ANTHROPIC_API_KEY)
                         codex, gemini  those CLIs, with their logins (untested presets)
                         command      any program: --command "prog args {prompt_file}"
  --model NAME         the model (default: the runner's own; claude-opus-5-5 for anthropic)
  --stages a,b         only these stages (plan seed verify link activities path demos)
  --files a,b          only these files (paths from DIR) in per-file stages
  --max-files N        annotate at most N files (default 40)
  --concurrency N      tasks at once in per-file stages (default 2)
  --allow-run          let agents run commands, to check claims by running them
  --demos              also build demos (needs a runnable codebase)
  --force              redo tasks already done; --replan to make a new plan
  --dry-run            write the prompts to .red-gen/prompts/ instead of running them

red review options: --runner, --model, --allow-run and --dry-run as above, and
  PROJECT...           folders with a red.toml (default: the nearest one)
  --root DIR           what the agent may read (default: the whole git repository)
  --seed a,b           also write first notes for these files (paths from the root)
  --max-tasks N        stop after N tasks, of about ten notes each (default 20)
  --report FILE        write what was decided, and why, as Markdown`;

function main(argv) {
  const args = [];
  const flags = {};
  const valued = new Set(['root', 'runner', 'model', 'stages', 'files', 'max-files', 'concurrency', 'command', 'effort', 'seed', 'max-tasks', 'report']);
  for (let i = 0; i < argv.length; i++) {
    const name = argv[i].startsWith('--') ? argv[i].slice(2) : null;
    if (name && valued.has(name)) flags[name] = argv[++i];
    else if (name) flags[name] = true;
    else args.push(argv[i]);
  }
  const command = args.shift();
  if (!command || command === 'help' || flags.help) {
    console.log(HELP);
    return 0;
  }
  if (command === 'generate') return generate(args[0] || flags.root || '.', flags);
  if (command === 'review') return review(args, flags);
  const root = flags.root ? path.resolve(flags.root) : findRoot(process.cwd());
  if (!root) {
    console.error('red: no red.toml here or above');
    return 2;
  }
  const ws = new Workspace();
  const project = ws.load(root);

  switch (command) {
    case 'check': {
      if (flags.fix) report(fix(project), 'fixed');
      const issues = check(project);
      if (flags.json) console.log(JSON.stringify(issues.map(({ fixable, ...i }) => ({ ...i, fixable: !!fixable })), null, 2));
      else printIssues(issues, project);
      return issues.some((i) => i.severity === 'error') ? 1 : 0;
    }
    case 'fix':
      report(fix(project), 'fixed');
      return 0;
    case 'ack': {
      if (!args.length) throw new Error('ack what?');
      for (const target of args) {
        for (const note of findNotes(project, target)) {
          const state = ack(note);
          console.log(`acknowledged ${note.key}${state ? ` (${state.status})` : ''}`);
        }
      }
      return 0;
    }
    case 'graph': {
      const g = graph(project);
      const parts = components(g);
      const edges = [...g.edges.values()].reduce((s, e) => s + e.size, 0) / 2;
      console.log(`${g.notes.length} notes, ${edges} connections, ${parts.length} component(s)`);
      for (const p of parts.slice(1)) console.log(`  island: ${p.join(', ')}`);
      if (flags.dot) {
        console.log('graph red {');
        const done = new Set();
        for (const [a, bs] of g.edges) for (const b of bs) {
          const k = [a, b].sort().join('|');
          if (!done.has(k)) (done.add(k), console.log(`  "${a}" -- "${b}";`));
        }
        console.log('}');
      }
      return parts.length > 1 ? 1 : 0;
    }
    case 'show': {
      const r = project.resolve(args[0], { file: null });
      if (r.error) throw new Error(r.error);
      if (r.absent) throw new Error(notHere(r, project));
      if (!r.note) {
        console.log(`${r.project.name}:${r.source}:${r.start}`);
        return 0;
      }
      const n = r.note;
      console.log(`${n.key}  [${n.kinds.join(' ')}]${n.source ? `  ${n.source}:${n.meta.at}` : ''}\n`);
      console.log(n.body);
      for (const l of n.links) {
        const t = n.project.resolve(l.target, n);
        console.log(`  -> ${l.target}: ${t.note ? t.note.key : t.error || (t.absent ? notHere(t, n.project) : `${t.source}:${t.start}`)}`);
      }
      return 0;
    }
    case 'context': {
      const { buildContext } = require('../core/context');
      const [file, line] = splitLocation(args.shift());
      const ctx = buildContext(ws, { file: path.resolve(file), line, question: args.join(' ') });
      console.log(ctx.system);
      console.log('\n==== volatile ====\n');
      console.log(ctx.context);
      return 0;
    }
    case 'sandbox': {
      const { makeSandbox } = require('../core/sandbox');
      const dir = makeSandbox(project, args[0]);
      console.log(dir);
      return 0;
    }
    default:
      console.error(`red: no command '${command}'\n\n${HELP}`);
      return 2;
  }
}

function generate(dir, flags) {
  const { Generator } = require('../core/generate/pipeline');
  const list = (v) => (v ? String(v).split(',').map((x) => x.trim()).filter(Boolean) : undefined);
  const g = new Generator(dir, {
    runner: flags.runner || 'claude-code', model: flags.model, command: flags.command, effort: flags.effort,
    stages: list(flags.stages), files: list(flags.files), maxFiles: flags['max-files'] ? Number(flags['max-files']) : undefined,
    concurrency: flags.concurrency ? Number(flags.concurrency) : undefined, allowRun: Boolean(flags['allow-run']),
    demos: Boolean(flags.demos), force: Boolean(flags.force), replan: Boolean(flags.replan), dryRun: Boolean(flags['dry-run']),
  });
  return g.run().then(() => 0);
}

function review(projects, flags) {
  const { Reviewer } = require('../core/review');
  const nearest = findRoot(process.cwd());
  if (!projects.length && !nearest) throw new Error('no red.toml here or above');
  const found = projects.length ? projects.map((p) => path.resolve(flags.root || '.', p)) : [nearest];
  for (const p of found) if (!fs.existsSync(path.join(p, 'red.toml'))) throw new Error(`${p} has no red.toml`);
  const reviewer = new Reviewer(flags.root || gitRoot(found[0]) || found[0], {
    projects: found, seed: flags.seed ? flags.seed.split(',').map((x) => x.trim()).filter(Boolean) : [],
    runner: flags.runner || 'claude-code', model: flags.model, command: flags.command, effort: flags.effort,
    allowRun: Boolean(flags['allow-run']), dryRun: Boolean(flags['dry-run']), report: flags.report,
    maxTasks: flags['max-tasks'] ? Number(flags['max-tasks']) : undefined,
  });
  return reviewer.run().then((clean) => (clean ? 0 : 1));
}

function gitRoot(dir) {
  try {
    return execFileSync('git', ['rev-parse', '--show-toplevel'], { cwd: dir, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
  } catch {
    return null;
  }
}

function findRoot(dir) {
  for (;;) {
    if (fs.existsSync(path.join(dir, 'red.toml'))) return dir;
    const up = path.dirname(dir);
    if (up === dir) return null;
    dir = up;
  }
}

function splitLocation(text) {
  const m = /^(.*?)(?::(\d+))?$/.exec(text);
  return [m[1], m[2] ? Number(m[2]) : 1];
}

function findNotes(project, target) {
  const byKey = project.workspace.note(target);
  if (byKey) return [byKey];
  if (target.endsWith('.red')) {
    const f = project.files.get(target);
    if (!f) throw new Error(`no file ${target}`);
    return f.notes.map((n) => project.byKey.get(n.key));
  }
  const r = project.resolve(target, { file: null });
  if (r.error || !r.note) throw new Error(r.error || `${target} is not a note`);
  return [r.note];
}

function notHere(r, project) {
  return `'${r.absent}' is an example of ${project.name}, and only loaded when ${project.name} itself is the project`;
}

function report(keys, verb) {
  if (keys.length) console.log(`${verb} ${keys.length} note(s):\n  ${keys.join('\n  ')}`);
}

function printIssues(issues, project) {
  const errors = issues.filter((i) => i.severity === 'error').length;
  for (const i of issues) {
    const where = i.file ? `${i.project}/${i.file}:${i.line || 1}` : i.project;
    console.log(`${i.severity === 'error' ? 'error' : 'warn '} ${where}  ${i.message}`);
  }
  const notes = project.notes.length;
  console.log(`\n${project.name}: ${notes} notes, ${errors} error(s), ${issues.length - errors} warning(s)`);
}

Promise.resolve()
  .then(() => main(process.argv.slice(2)))
  .then((code) => { process.exitCode = code; })
  .catch((e) => {
    console.error(`red: ${e.message}`);
    process.exitCode = 2;
  });
