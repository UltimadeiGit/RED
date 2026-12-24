'use strict';
// `red generate`: adds RED to a codebase that doesn't have it, stage by stage,
// with the same roles a person would give the work to:
//
//   plan        survey the codebase; choose modules, files, concepts and a goal
//   seed        notes on each chosen file                         (one task per file)
//   verify      check each file's notes against the code          (one task per file)
//   link        concepts, and links that join everything          (until RED finds no broken links)
//   activities  PRIMM activities, with checks                     (one task per module)
//   path        a learning path through it all
//   demos       demos that drive the real code                    (only with --demos)
//
// Every task's output is checked by RED itself before it's accepted, and sent
// back to the agent with the problems if not. Progress is kept in .red-gen/, so
// a run that stops can be started again and carries on.

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { execFileSync } = require('child_process');
const { Workspace, toPosix } = require('../project');
const { check, fix } = require('../check');
const { scan, listing } = require('./scan');
const { makeRunner } = require('./runners');
const { system, task } = require('./prompts');
const { validateRedFile, deferrals, feedback } = require('./validate');
const { mayWrite } = require('./tools');

const ALL_STAGES = ['plan', 'seed', 'verify', 'link', 'activities', 'path'];
const RETRIES = 2;

class Generator {
  constructor(root, opts = {}) {
    this.root = path.resolve(root);
    this.opts = opts;
    this.work = path.join(this.root, '.red-gen');
    fs.mkdirSync(path.join(this.work, 'logs'), { recursive: true });
    this.stateFile = path.join(this.work, 'state.json');
    this.state = fs.existsSync(this.stateFile) ? JSON.parse(fs.readFileSync(this.stateFile, 'utf8')) : { tasks: {} };
    this.runner = opts.runnerObject || makeRunner(opts);
    this.say = opts.log || ((s) => console.log(s));
    this.costs = [];
  }

  save() {
    fs.writeFileSync(this.stateFile, JSON.stringify(this.state, null, 2));
  }

  async run() {
    const stages = this.opts.stages || [...ALL_STAGES, ...(this.opts.demos ? ['demos'] : [])];
    this.say(`RED generate in ${this.root}, with ${this.runner.name}${this.opts.allowRun ? ', allowed to run commands' : ''}`);
    for (const stage of stages) {
      if (stage !== 'plan' && !this.planned) this.loadPlan();
      this.say(`\n== ${stage}`);
      await this[stage]();
      if (this.opts.dryRun && stage === 'plan' && !this.planned) {
        this.say('(dry run: the later stages need a plan, so stop here)');
        break;
      }
    }
    if (!this.opts.dryRun) this.finish();
  }

  // --- one task: run, check, retry with the problems ---------------------------------

  async task(key, stage, vars, { validate, hash } = {}) {
    const done = this.state.tasks[key];
    if (done && done.ok && (!hash || done.hash === hash) && !this.opts.force) {
      this.say(`  ${key}: already done`);
      return true;
    }
    const sys = system(stage);
    let fb = '';
    for (let attempt = 0; attempt <= RETRIES; attempt++) {
      const prompt = task(stage, { ...vars, feedback: fb });
      if (this.opts.dryRun) {
        const file = path.join(this.work, 'prompts', `${key.replace(/[^\w.-]+/g, '_')}.md`);
        fs.mkdirSync(path.dirname(file), { recursive: true });
        fs.writeFileSync(file, `${sys}\n\n=====================  TASK  =====================\n\n${prompt}`);
        this.say(`  ${key}: prompt written to ${path.relative(this.root, file)} (${Math.round((sys.length + prompt.length) / 4)} tokens or so)`);
        return false;
      }
      const started = Date.now();
      this.say(`  ${key}: working${attempt ? ` (attempt ${attempt + 1})` : ''}...`);
      // Which files git could restore, as they are before the agent starts.
      const before = this.runner.writesSafely ? null : { files: snapshot(this.root), clean: gitClean(this.root) };
      let result;
      try {
        result = await this.runner.run({ system: sys, prompt, root: this.root, check: () => this.checkReport() });
      } catch (e) {
        this.say(`  ${key}: the agent failed: ${e.message}`);
        this.log(key, attempt, prompt, `FAILED: ${e.message}`);
        if (attempt === RETRIES) return this.record(key, hash, false, e.message);
        continue;
      }
      if (before) this.guard(before, key);
      if (result.cost) this.costs.push(`${key}: ${result.cost}`);
      const verdict = validate ? validate() : { errors: [], warnings: [] };
      this.log(key, attempt, prompt, result.text, verdict);
      const secs = Math.round((Date.now() - started) / 1000);
      if (!verdict.errors.length) {
        this.say(`  ${key}: done in ${secs}s${verdict.warnings.length ? `, ${verdict.warnings.length} warning(s)` : ''}${result.cost ? ` [${result.cost}]` : ''}`);
        return this.record(key, hash, true);
      }
      this.say(`  ${key}: ${verdict.errors.length} problem(s) after ${secs}s; ${attempt < RETRIES ? 'sending them back' : 'giving up'}`);
      fb = feedback(verdict, 'Your work');
    }
    return this.record(key, hash, false, 'still had problems after retries');
  }

  record(key, hash, ok, why) {
    this.state.tasks[key] = { ok, hash, at: new Date().toISOString(), ...(why ? { why } : {}) };
    this.save();
    return ok;
  }

  log(key, attempt, prompt, text, verdict) {
    const file = path.join(this.work, 'logs', `${key.replace(/[^\w.-]+/g, '_')}.md`);
    const v = verdict ? `\n\n## RED's checks\n\nErrors:\n${verdict.errors.map((e) => `- ${e}`).join('\n') || '- none'}\n\nWarnings:\n${verdict.warnings.map((e) => `- ${e}`).join('\n') || '- none'}` : '';
    fs.appendFileSync(file, `\n\n# Attempt ${attempt + 1}\n\n## The agent's report\n\n${text}${v}\n`);
  }

  // Agents run as command-line tools can write anywhere they're allowed to. Undo
  // any change outside RED's own files, where git makes that safe.
  guard(before, key) {
    const after = snapshot(this.root);
    const changed = [...new Set([...before.files.keys(), ...after.keys()])].filter((f) => before.files.get(f) !== after.get(f) && !mayWrite(f));
    for (const f of changed) {
      if (before.clean.has(f) && before.files.has(f)) {
        execFileSync('git', ['checkout', '--', f], { cwd: this.root });
        this.say(`  ${key}: the agent changed ${f}, which isn't a RED file; restored it from git`);
      } else if (!before.files.has(f) && after.has(f)) {
        fs.rmSync(path.join(this.root, f), { force: true });
        this.say(`  ${key}: the agent created ${f}, which isn't a RED file; removed it`);
      } else {
        this.say(`  ${key}: WARNING: the agent changed ${f}, which isn't a RED file, and git can't restore it safely. Check it.`);
      }
    }
  }

  // --- the plan ---------------------------------------------------------------------

  async plan() {
    const planFile = path.join(this.work, 'plan.json');
    if (fs.existsSync(planFile) && !this.opts.force && !this.opts.replan) {
      this.say('  plan: already made (.red-gen/plan.json); --replan to make it again');
      return;
    }
    const { source, docs } = scan(this.root);
    const readme = docs.find((d) => /^readme/i.test(path.basename(d.path)) && !d.path.includes('/')) || docs.find((d) => /^readme/i.test(path.basename(d.path)));
    const readmeText = readme ? `Its README (${readme.path}), to start with:\n\n\`\`\`\n${fs.readFileSync(path.join(this.root, readme.path), 'utf8').slice(0, 6000)}\n\`\`\`` : 'It has no README at the top.';
    const ok = await this.task('plan', 'plan', {
      root: this.root, files: listing(source), readme: readmeText, maxFiles: this.opts.maxFiles || 40,
      planFile: toPosix(path.relative(this.root, planFile)),
    }, { validate: () => this.validatePlan(planFile) });
    if (ok) {
      this.loadPlan();
      this.writeManifests();
      this.say(`  plan: ${this.planned.modules.length} module(s), ${this.planned.files.length} file(s), ${this.planned.concepts.length} concept(s)`);
    }
  }

  validatePlan(file) {
    const errors = [];
    if (!fs.existsSync(file)) return { errors: [`${path.relative(this.root, file)} was not written`], warnings: [] };
    let p;
    try {
      p = JSON.parse(fs.readFileSync(file, 'utf8'));
    } catch (e) {
      return { errors: [`the plan is not valid JSON: ${e.message}`], warnings: [] };
    }
    if (!Array.isArray(p.modules) || !p.modules.length) errors.push('"modules" must list at least one module');
    if (!Array.isArray(p.files) || !p.files.length) errors.push('"files" must list the files to annotate');
    const names = new Set((p.modules || []).map((m) => m.name));
    for (const m of p.modules || []) {
      if (!m.name || !/^[a-z0-9][a-z0-9_-]*$/.test(m.name)) errors.push(`module name '${m.name}' must be lower-case letters, digits, - or _`);
      if (!fs.existsSync(path.join(this.root, m.root || '.'))) errors.push(`module ${m.name}: root '${m.root}' doesn't exist`);
      for (const d of m.depends || []) if (!names.has(d)) errors.push(`module ${m.name} depends on '${d}', which isn't a module`);
    }
    for (const f of p.files || []) {
      if (!fs.existsSync(path.join(this.root, f.path))) errors.push(`file '${f.path}' doesn't exist`);
      if (!names.has(f.module)) errors.push(`file '${f.path}' is in module '${f.module}', which isn't a module`);
      else {
        const m = p.modules.find((x) => x.name === f.module);
        const rel = path.relative(path.join(this.root, m.root || '.'), path.join(this.root, f.path));
        if (rel.startsWith('..')) errors.push(`file '${f.path}' is not inside module ${m.name}'s root '${m.root}'`);
      }
    }
    return { errors, warnings: [] };
  }

  loadPlan() {
    const file = path.join(this.work, 'plan.json');
    if (!fs.existsSync(file)) throw new Error('there is no plan yet: run the plan stage first');
    this.planned = JSON.parse(fs.readFileSync(file, 'utf8'));
    this.planned.concepts ||= [];
    this.modules = new Map(this.planned.modules.map((m) => [m.name, { ...m, abs: path.resolve(this.root, m.root || '.') }]));
    if (this.opts.files) {
      const want = new Set(this.opts.files);
      this.planned.files = this.planned.files.filter((f) => want.has(f.path));
    }
    this.planned.files = this.planned.files.slice(0, this.opts.maxFiles || 1e9);
  }

  // Every module gets a red.toml, if the planner didn't write one.
  writeManifests() {
    for (const m of this.modules.values()) {
      const file = path.join(m.abs, 'red.toml');
      if (fs.existsSync(file)) continue;
      const deps = (m.depends || []).map((d) => `${d} = ${JSON.stringify(toPosix(path.relative(m.abs, this.modules.get(d).abs)) || '.')}`);
      const readme = ['README.md', 'readme.md', 'README.rst', 'README'].find((r) => fs.existsSync(path.join(m.abs, r)));
      fs.writeFileSync(file, [`name = ${JSON.stringify(m.name)}`, `title = ${JSON.stringify(m.title || m.name)}`,
        ...(deps.length ? ['', '[depends]', ...deps] : []), ...(readme ? ['', '[tutor]', `overview = [${JSON.stringify(readme)}]`] : []), ''].join('\n'));
      this.say(`  wrote ${toPosix(path.relative(this.root, file))}`);
    }
  }

  // --- projects, notes, and the index agents link by --------------------------------

  workspace() {
    const ws = new Workspace();
    for (const m of this.modules.values()) if (fs.existsSync(path.join(m.abs, 'red.toml'))) ws.load(m.abs);
    return ws;
  }

  projectOf(ws, name) {
    return [...ws.projects.values()].find((p) => p.name === name);
  }

  moduleOrder() {
    const done = [];
    const visit = (name, seen = new Set()) => {
      if (done.includes(name) || seen.has(name)) return;
      seen.add(name);
      for (const d of this.modules.get(name).depends || []) visit(d, seen);
      done.push(name);
    };
    for (const name of this.modules.keys()) visit(name);
    return done;
  }

  fileInfo(f) {
    const m = this.modules.get(f.module);
    const rel = toPosix(path.relative(m.abs, path.join(this.root, f.path)));
    return { module: m, rel, red: `${rel}.red`, abs: path.join(this.root, f.path) };
  }

  // Notes as an agent in `fromModule` should link to them.
  index(ws, fromModule, { kinds } = {}) {
    const lines = [];
    for (const p of ws.projects.values()) {
      for (const n of p.notes) {
        if (kinds && !n.kinds.some((k) => kinds.includes(k))) continue;
        const local = n.source ? `${n.source}#${n.id}` : `${n.file}#${n.id}`;
        const target = p.name === fromModule ? local : `${p.name}:${local}`;
        const first = (n.parts.main.replace(/\s+/g, ' ').match(/^.{0,160}?[.!?](\s|$)/) || [n.parts.main.slice(0, 160)])[0].trim();
        lines.push(`- [[${target}]] (${n.kinds.join(' ')}): ${first}`);
      }
    }
    return lines.length ? lines.join('\n') : '(none yet)';
  }

  concepts(moduleName) {
    const list = this.planned.concepts.filter((c) => !moduleName || c.module === moduleName || !c.module);
    return list.length ? list.map((c) => `- \`concept:${c.id}\`${c.module && c.module !== moduleName ? ` (in ${c.module}: \`${c.module}:concept:${c.id}\`)` : ''}: ${c.idea}`).join('\n') : '(none planned)';
  }

  // --- seed and verify: one task per file ----------------------------------------

  async seed() {
    await this.perFile('seed', (f, info, ws) => ({
      file: f.path, redFile: toPosix(path.relative(this.root, path.join(info.module.abs, info.red))), module: info.module.name,
      moduleRoot: toPosix(path.relative(this.root, info.module.abs)) || '.', summary: this.planned.summary || '', why: f.why || '',
      concepts: this.concepts(info.module.name), existing: this.index(ws, info.module.name),
      later: this.laterFiles(f, info.module.name).join('\n') || '(none)',
    }));
  }

  async verify() {
    const runPolicy = this.opts.allowRun
      ? 'You may run commands (tests, small scripts, the project\'s tools) to check claims. Do, where it settles a question; don\'t change anything outside RED\'s files while doing so.'
      : 'You can\'t run commands in this job, so check claims by reading the code, including what it calls; mark claims that only running could settle as unverified.';
    await this.perFile('verify', (f, info) => ({
      file: f.path, redFile: toPosix(path.relative(this.root, path.join(info.module.abs, info.red))), module: info.module.name, runPolicy,
    }), { needsNotes: true });
  }

  laterFiles(current, moduleName) {
    return this.planned.files.filter((g) => g !== current && !(this.state.tasks[`seed:${g.path}`] || {}).ok).map((g) => {
      const info = this.fileInfo(g);
      return g.module === moduleName ? info.rel : `${g.module}:${info.rel}`;
    });
  }

  async perFile(stage, vars, { needsNotes = false } = {}) {
    const order = this.moduleOrder();
    const files = [...this.planned.files].sort((a, b) => order.indexOf(a.module) - order.indexOf(b.module));
    const queue = files.filter((f) => !needsNotes || fs.existsSync(path.join(this.fileInfo(f).module.abs, this.fileInfo(f).red)));
    await pool(queue, this.opts.concurrency || 2, async (f) => {
      const info = this.fileInfo(f);
      if (!fs.existsSync(info.abs)) return this.say(`  ${stage}:${f.path}: the file is gone; skipped`);
      const ws = this.workspace();
      const later = this.laterFiles(f, info.module.name);
      const hash = sha(fs.readFileSync(info.abs));
      await this.task(`${stage}:${f.path}`, stage, vars(f, info, ws), {
        hash,
        validate: () => {
          const project = this.projectOf(this.workspace(), info.module.name);
          return validateRedFile(project, info.red, { deferred: deferrals({ laterFiles: later.map((l) => l.replace(/^[^:]+:/, '')), stage }) });
        },
      });
    });
  }

  // --- link: concepts and links, until nothing's broken ------------------------------

  async link() {
    const rounds = this.opts.linkRounds || 3;
    for (let round = 1; round <= rounds; round++) {
      const all = this.linkProblems();
      // Errors decide whether another round is needed; warnings are worth showing.
      const problems = all.filter((p) => p.startsWith('error'));
      const key = `link:${round}`;
      const prev = this.state.tasks[key];
      // The first round always runs once, to write the concepts; later rounds only
      // while something is still broken.
      if (!problems.length && (round > 1 || (prev && prev.ok && !this.opts.force))) break;
      delete this.state.tasks[key];
      const ws = this.workspace();
      await this.task(key, 'link', {
        modules: [...this.modules.values()].map((m) => `${m.name} (${toPosix(path.relative(this.root, m.abs)) || '.'})`).join(', '),
        issues: all.join('\n') || '(none: but concepts still need writing, and links checking)',
        concepts: this.concepts(null), index: this.index(ws, null),
      }, { validate: () => this.validateAll('link') });
      if (this.opts.dryRun) return;
    }
    const left = this.linkProblems().filter((p) => p.startsWith('error'));
    this.say(left.length ? `  ${left.length} link problem(s) remain:\n    ${left.slice(0, 20).join('\n    ')}` : '  every link resolves, and the notes form one graph');
  }

  linkProblems() {
    const out = [];
    const ws = this.workspace();
    for (const p of ws.projects.values()) {
      for (const i of check(p)) {
        if (['unstamped', 'moved', 'changed', 'upstream', 'file-changed', 'no-overview'].includes(i.code)) continue;
        out.push(`${i.severity} ${i.project}/${i.file}:${i.line || 1}  ${i.message}`);
      }
    }
    return [...new Set(out)];
  }

  validateAll(stage) {
    const errors = [];
    const warnings = [];
    for (const p of this.workspace().projects.values()) {
      for (const rel of p.files.keys()) {
        const v = validateRedFile(p, rel, { deferred: deferrals({ stage }) });
        errors.push(...v.errors.map((e) => `${p.name}/${rel}: ${e}`));
        warnings.push(...v.warnings.map((e) => `${p.name}/${rel}: ${e}`));
      }
    }
    if (stage === 'link') {
      for (const p of this.problemsOf('island')) errors.push(p);
    }
    return { errors, warnings };
  }

  problemsOf(code) {
    const ws = this.workspace();
    return [...new Set([...ws.projects.values()].flatMap((p) => check(p).filter((i) => i.code === code).map((i) => `${i.project}/${i.file}: ${i.message}`)))];
  }

  // --- activities, path, demos --------------------------------------------------------

  runPolicy() {
    return this.opts.allowRun
      ? 'You may run commands: run every check script against the original code (it must fail) and against a correct solution, made in a temporary copy you then delete (it must pass).'
      : 'You can\'t run commands in this job: write checks only where you\'re confident of them, and say in your report that they are untested.';
  }

  async activities() {
    for (const name of this.moduleOrder()) {
      const m = this.modules.get(name);
      const ws = this.workspace();
      const project = this.projectOf(ws, name);
      const codeNotes = project ? project.notes.filter((n) => n.source).length : 0;
      if (codeNotes < 3) {
        this.say(`  activities:${name}: only ${codeNotes} notes on code; skipped`);
        continue;
      }
      await this.task(`activities:${name}`, 'activities', {
        module: name, moduleRoot: toPosix(path.relative(this.root, m.abs)) || '.', goal: this.planned.goal || '',
        ideas: (this.planned.activityIdeas || []).join('; ') || '(none)', runnable: this.planned.runnable || 'unknown',
        runPolicy: this.runPolicy(), count: Math.max(4, Math.min(12, Math.round(codeNotes / 5))), index: this.index(ws, name),
      }, { validate: () => this.validateAll('activities') });
    }
  }

  async path() {
    // The path lives in the module a learner would start from: one that builds on
    // the others, if there is one.
    const order = this.moduleOrder();
    const name = [...order].reverse().find((n) => (this.modules.get(n).depends || []).length) || order[0];
    const m = this.modules.get(name);
    await this.task('path', 'path', {
      modules: order.join(', '), moduleRoot: toPosix(path.relative(this.root, m.abs)) || '.', pathId: 'start-here',
      goal: this.planned.goal || '', index: this.index(this.workspace(), name),
    }, { validate: () => this.validateAll('path') });
  }

  async demos() {
    if (!this.planned.runnable || /^no\b/i.test(this.planned.runnable)) return this.say('  demos: the plan says the code can\'t be run; skipped');
    for (const name of this.moduleOrder()) {
      const m = this.modules.get(name);
      await this.task(`demos:${name}`, 'demos', {
        module: name, moduleRoot: toPosix(path.relative(this.root, m.abs)) || '.', runnable: this.planned.runnable,
        runPolicy: this.runPolicy(), index: this.index(this.workspace(), name),
      }, { validate: () => this.validateAll('demos') });
    }
  }

  // --- the end: stamp everything, and report ------------------------------------------

  checkReport() {
    const lines = [];
    for (const p of this.workspace().projects.values()) {
      for (const i of check(p)) if (!['unstamped', 'moved'].includes(i.code)) lines.push(`${i.severity} ${i.project}/${i.file}:${i.line || 1}  ${i.message}`);
    }
    return lines.length ? [...new Set(lines)].slice(0, 200).join('\n') : 'no problems';
  }

  finish() {
    if (!this.modules) return;
    const ws = this.workspace();
    for (const p of ws.projects.values()) fix(p);
    const after = this.workspace();
    const notes = after.allNotes().length;
    const issues = [...after.projects.values()].flatMap((p) => check(p));
    const errors = [...new Set(issues.filter((i) => i.severity === 'error').map((i) => `${i.project}/${i.file}:${i.line || 1}  ${i.message}`))];
    const failed = Object.entries(this.state.tasks).filter(([, t]) => !t.ok).map(([k, t]) => `${k}: ${t.why}`);
    const report = [
      `# RED generate: ${new Date().toISOString()}`, '',
      `${notes} notes in ${after.projects.size} module(s). ${errors.length} error(s) from red check.`, '',
      ...(failed.length ? ['## Tasks that did not finish', ...failed.map((f) => `- ${f}`), ''] : []),
      ...(errors.length ? ['## Errors', ...errors.map((e) => `- ${e}`), ''] : []),
      ...(this.costs.length ? ['## Usage', ...this.costs.map((c) => `- ${c}`), ''] : []),
      'The agents\' own reports are in .red-gen/logs/. Read the notes before relying on them: agents can be wrong.',
    ].join('\n');
    fs.writeFileSync(path.join(this.work, 'report.md'), report);
    this.say(`\n${notes} notes; ${errors.length} error(s) from red check; ${failed.length} task(s) unfinished. Report: .red-gen/report.md`);
  }
}

// --- helpers ------------------------------------------------------------------------

function sha(buf) {
  const text = (Buffer.isBuffer(buf) ? buf.toString('utf8') : String(buf)).replace(/\r\n/g, '\n');
  return crypto.createHash('sha256').update(text).digest('hex').slice(0, 16);
}

async function pool(items, n, fn) {
  let next = 0;
  const workers = Array.from({ length: Math.max(1, n) }, async () => {
    while (next < items.length) {
      const item = items[next++];
      await fn(item);
    }
  });
  await Promise.all(workers);
}

// mtime and size of every file, to see what an agent changed.
function snapshot(root) {
  const out = new Map();
  const walk = (dir) => {
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
      if (['.git', 'node_modules', 'target', '.red-gen'].includes(e.name)) continue;
      const abs = path.join(dir, e.name);
      if (e.isDirectory()) walk(abs);
      else {
        const s = fs.statSync(abs);
        out.set(toPosix(path.relative(root, abs)), `${s.mtimeMs}:${s.size}`);
      }
    }
  };
  walk(root);
  return out;
}

// The files git has, unmodified: checking these out again restores them exactly.
function gitClean(root) {
  try {
    const dirty = new Set(execFileSync('git', ['status', '--porcelain', '--untracked-files=no'], { cwd: root, encoding: 'utf8' })
      .split('\n').filter(Boolean).map((l) => l.slice(3)));
    return new Set(execFileSync('git', ['ls-files'], { cwd: root, encoding: 'utf8', maxBuffer: 64 << 20 })
      .split('\n').filter((f) => f && !dirty.has(f)));
  } catch {
    return new Set();
  }
}

module.exports = { Generator, ALL_STAGES, snapshot };
