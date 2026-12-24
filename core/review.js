'use strict';
// `red review`: an agent reviews the notes that `red check` flags, as
// prompts/review-change.md asks, and writes first notes for files given to it.
//
// The agent never acks. It writes down a verdict and a reason for every flagged
// note; RED checks the verdicts against what was really changed, and acks those
// notes itself. What fails is put back as it was, and stays flagged.

const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');
const { Workspace, toPosix } = require('./project');
const { check, fix, ack, reanchor } = require('./check');
const { Generator, snapshot } = require('./generate/pipeline');
const { validateRedFile } = require('./generate/validate');
const { mayWrite } = require('./generate/tools');

// Problems that only a judgement on the note settles. The rest are settled when
// the check no longer reports them.
const JUDGED = new Set(['changed', 'upstream', 'file-changed', 'lost']);
const VERDICTS = ['true', 'corrected', 'removed'];
// Reviewing one note can flag those that link to it, so go round again.
const ROUNDS = 4;
// How much goes to one agent: flagged problems, where a new file counts as SEED.
const BATCH = 10;
const SEED = 5;
const DIFF_LINES = 400;

class Reviewer extends Generator {
  // opts.projects: folders with a red.toml. opts.seed: files without notes, from the root.
  constructor(root, opts = {}) {
    super(root, { ...opts, force: true, restricted: true });
    this.dirs = (opts.projects || [this.root]).map((p) => path.resolve(this.root, p));
    this.seeds = (opts.seed || []).map(toPosix);
    this.verdictFile = path.join(this.work, 'verdicts.json');
    this.reviewed = [];
    this.also = new Map();
    // Its own folder never shows up as something to commit.
    fs.writeFileSync(path.join(this.work, '.gitignore'), '*\n');
  }

  workspace() {
    const ws = new Workspace();
    for (const d of this.dirs) ws.load(d);
    return ws;
  }

  // Everything RED reports in the projects under review, once each.
  problems(ws = this.workspace()) {
    const found = new Map();
    for (const d of this.dirs) {
      for (const i of check(ws.load(d))) found.set(`${i.root}|${i.file}|${i.code}|${i.message}`, i);
    }
    return found;
  }

  checkReport() {
    const lines = [...this.problems().values()].map((i) => `${i.severity} ${i.key || `${i.project}:${i.file}`}  ${i.message}`);
    return lines.join('\n') || 'no problems';
  }

  fixAll() {
    for (const d of this.dirs) fix(this.workspace().load(d));
  }

  unwritten() {
    return this.seeds.filter((f) => fs.existsSync(path.join(this.root, f)) && !fs.existsSync(path.join(this.root, `${f}.red`)));
  }

  async run() {
    this.say(`RED review in ${this.root}, with ${this.runner.name}`);
    const most = this.opts.maxTasks || 20;
    const failed = new Set();
    let used = 0;
    rounds: for (let round = 1; round <= ROUNDS; round++) {
      if (!this.opts.dryRun) this.fixAll();
      const batches = this.batches().map((b) => b.filter((i) => !failed.has(i.red))).filter((b) => b.length);
      if (!batches.length) break;
      this.say(`\n== round ${round}: ${batches.length} task(s)`);
      for (const batch of batches) {
        if (used === most) {
          this.say(`  stopped after ${most} task(s) (--max-tasks)`);
          break rounds;
        }
        const key = `review:${++used}`;
        if (await this.review(key, batch)) continue;
        if (this.opts.dryRun) continue;
        batch.forEach((i) => failed.add(i.red));
        // An agent that can't even run won't do better on the next batch.
        if (this.failure) break rounds;
      }
      if (this.opts.dryRun) return true;
    }
    return this.conclude();
  }

  // The work, by .red file, in portions for one agent each.
  batches() {
    const items = new Map();
    for (const i of this.problems().values()) {
      const red = toPosix(path.relative(this.root, path.join(i.root, i.file)));
      if (!items.has(red)) items.set(red, { red, root: i.root, file: i.file, issues: [], weight: 0 });
      const item = items.get(red);
      item.issues.push(i);
      item.weight++;
    }
    for (const f of this.unwritten()) {
      const root = Workspace.findRoot(path.join(this.root, f));
      if (!root) {
        this.say(`  ${f}: there is no red.toml above it; skipped`);
        continue;
      }
      const red = `${f}.red`;
      items.set(red, { red, root, file: toPosix(path.relative(root, path.join(this.root, red))), issues: [], weight: SEED, seed: true });
    }
    const out = [];
    let room = 0;
    for (const item of items.values()) {
      if (item.weight > room || !out.length) {
        out.push([]);
        room = BATCH;
      }
      out[out.length - 1].push(item);
      room -= item.weight;
    }
    return out;
  }

  async review(key, batch) {
    this.failure = null;
    fs.rmSync(this.verdictFile, { force: true });
    const saved = this.contents();
    // Say where edited code is now, so that agents and checks look at the right lines.
    if (!this.opts.dryRun) {
      const ws = this.workspace();
      for (const i of batch.flatMap((b) => b.issues)) if (i.code === 'changed') reanchor(ws.note(i.key));
    }
    const before = this.workspace();
    const start = { saved: this.contents(), texts: texts(before), exact: texts(before, true), errors: new Set(batch.flatMap((b) => (b.seed ? [] : this.fileErrors(before, b)))) };
    const issues = batch.flatMap((b) => b.issues);
    const judged = [...new Set(issues.filter((i) => JUDGED.has(i.code)).map((i) => i.key))];
    const ok = await this.task(key, 'review', {
      work: batch.map((b) => this.describe(b)).join('\n\n'), judged: judged.map((k) => `- \`${k}\``).join('\n') || '(none)',
      verdictFile: toPosix(path.relative(this.root, this.verdictFile)), runPolicy: this.runPolicy(),
    }, { validate: () => this.verdict(batch, judged, start) });
    if (this.opts.dryRun) return false;
    if (!ok) {
      this.putBack(saved);
      const why = this.state.tasks[key].why;
      if (!/^still had problems/.test(why)) this.failure = why;
      this.say(`  ${key}: its changes were undone`);
      return false;
    }
    const verdicts = JSON.parse(fs.readFileSync(this.verdictFile, 'utf8')).filter((v) => judged.includes(v.note));
    for (const v of verdicts) if (v.verdict !== 'removed') ack(this.workspace().note(v.note));
    this.reviewed.push(...verdicts);
    this.fixAll();
    const after = texts(this.workspace());
    for (const k of new Set([...start.texts.keys(), ...after.keys()])) {
      if (judged.includes(k) || start.texts.get(k) === after.get(k)) continue;
      this.also.set(k, !start.texts.has(k) ? 'new' : after.has(k) ? 'corrected' : 'removed');
    }
    return true;
  }

  runPolicy() {
    return this.opts.allowRun
      ? 'You may run commands (tests, small scripts) to check claims, activities and demos. Change nothing outside RED\'s files while doing so.'
      : 'You can\'t run commands in this job. Check by reading, and say in your reasons what only running could settle.';
  }

  describe({ red, root, file, issues, seed }) {
    const source = red.slice(0, -'.red'.length);
    if (seed) return `### \`${red}\`: to be written\n\n\`${source}\` has no notes yet. Its links are relative to \`${toPosix(path.relative(this.root, root)) || '.'}\`.`;
    const flagged = issues.map((i) => `- ${i.key ? `\`${i.key}\`: ` : ''}${i.message}`).join('\n');
    const onCode = issues.some((i) => ['changed', 'file-changed', 'lost'].includes(i.code));
    const diff = onCode && codeChange(this.root, source, red);
    const fence = diff && '`'.repeat(Math.max(3, ...(diff.match(/`+/g) || []).map((t) => t.length + 1)));
    return `### \`${red}\`\n\n${flagged}${diff ? `\n\nHow \`${source}\` has changed since these notes were last touched:\n\n${fence}diff\n${diff}\n${fence}` : ''}`;
  }

  fileErrors(ws, { root, file }) {
    return validateRedFile(ws.load(root), file).errors.map((e) => `${file}: ${e}`);
  }

  // Whether the agent has done what it says, for every note it was asked about.
  verdict(batch, judged, start) {
    const errors = [];
    const name = toPosix(path.relative(this.root, this.verdictFile));
    let list = [];
    try {
      list = JSON.parse(fs.readFileSync(this.verdictFile, 'utf8'));
      if (!Array.isArray(list)) throw new Error('it must be a list');
    } catch (e) {
      if (judged.length) errors.push(`${name} can't be read: ${e.message}`);
      list = [];
      if (!judged.length) fs.writeFileSync(this.verdictFile, '[]');
    }
    const ws = this.workspace();
    const now = texts(ws, true);
    for (const key of judged) {
      const given = list.filter((v) => v && v.note === key);
      if (given.length !== 1) {
        errors.push(`${name} must have exactly one verdict on ${key}; it has ${given.length}`);
        continue;
      }
      const { verdict, why } = given[0];
      if (!VERDICTS.includes(verdict)) errors.push(`${key}: the verdict must be one of ${VERDICTS.join(', ')}`);
      if (typeof why !== 'string' || why.trim().length < 15) errors.push(`${key}: "why" must say, in a sentence, what in the code settles it`);
      const same = now.get(key) === start.exact.get(key);
      if (verdict === 'removed' && now.has(key)) errors.push(`${key}: the verdict is "removed", but the note is still there`);
      if (verdict !== 'removed' && !now.has(key)) errors.push(`${key}: the note is gone, but the verdict isn't "removed"`);
      else if (verdict === 'true' && !same) errors.push(`${key}: the verdict is "true", but you changed the note. Say "corrected"`);
      else if (verdict === 'corrected' && same) errors.push(`${key}: the verdict is "corrected", but the note hasn't changed`);
    }
    for (const b of batch) {
      if (!fs.existsSync(path.join(this.root, b.red))) {
        if (b.seed) errors.push(`${b.red} was not written`);
        continue;
      }
      errors.push(...this.fileErrors(ws, b).filter((e) => !start.errors.has(e)));
    }
    for (const [f, data] of this.contents()) {
      const old = start.saved.get(f);
      if ((!old || !old.equals(data)) && !this.owns(f)) errors.push(`${f} belongs to another project: ${old ? 'put it back as it was' : 'remove it'}`);
    }
    const left = this.problems(ws);
    for (const i of batch.flatMap((b) => b.issues)) {
      if (!JUDGED.has(i.code) && left.has(`${i.root}|${i.file}|${i.code}|${i.message}`)) errors.push(`${i.project}/${i.file}: still reported: ${i.message}`);
    }
    return { errors, warnings: [] };
  }

  // Whether a file is part of the projects under review, not of one they build on.
  owns(f) {
    return this.dirs.includes(Workspace.findRoot(path.join(this.root, f)));
  }

  // RED's files as they are, to go back to if a task fails.
  contents() {
    return new Map([...snapshot(this.root).keys()].filter(mayWrite)
      .map((f) => [f, fs.readFileSync(path.join(this.root, f))]));
  }

  putBack(saved) {
    for (const f of this.contents().keys()) if (!saved.has(f)) fs.rmSync(path.join(this.root, f));
    for (const [f, data] of saved) {
      const abs = path.join(this.root, f);
      if (fs.existsSync(abs) && fs.readFileSync(abs).equals(data)) continue;
      fs.mkdirSync(path.dirname(abs), { recursive: true });
      fs.writeFileSync(abs, data);
    }
  }

  // Says what was done, and returns whether nothing is left to do.
  conclude() {
    const open = [...[...this.problems().values()].map((i) => [i.key || `${i.project}:${i.file}`, i.message]),
      ...this.unwritten().map((f) => [f, 'has no notes'])];
    const out = [];
    if (this.reviewed.length) out.push('| Note | Verdict | Why |', '|---|---|---|', ...this.reviewed.map((v) => `| \`${v.note}\` | ${v.verdict} | ${cell(v.why)} |`), '');
    if (this.also.size) out.push('**Other notes that changed**', '', ...[...this.also].map(([k, what]) => `- \`${k}\`: ${what}`), '');
    if (this.failure) out.push(`**The agent failed**: ${cell(this.failure)}`, '');
    if (open.length) out.push('**Still open**', '', ...open.map(([k, m]) => `- \`${k}\`: ${cell(m)}`), '');
    const report = out.join('\n') || 'Every note is up to date.\n';
    if (this.opts.report) {
      fs.mkdirSync(path.dirname(path.resolve(this.opts.report)), { recursive: true });
      // GitHub takes no more than 65,536 characters in a pull request.
      fs.writeFileSync(this.opts.report, report.length > 60000 ? `${report.slice(0, 60000)}\n\n(cut here)\n` : report);
    }
    this.say(`\n${report}`);
    if (this.costs.length) this.say(`Cost: ${this.costs.join('; ')}`);
    return !open.length;
  }
}

// What each note says, without what RED itself keeps in it. Where it is counts
// only if asked: an agent may correct a range, but RED moves them too.
function texts(ws, where = false) {
  return new Map(ws.allNotes().map((n) => {
    const { at, hash, up, ...meta } = n.meta;
    return [n.key, JSON.stringify([meta, n.parts, where && at])];
  }));
}

// An agent's words, on one line of a table, notifying nobody.
function cell(s) {
  return String(s).replace(/\s+/g, ' ').replace(/</g, '&lt;').replace(/\|/g, '\\|').replace(/@/g, '@<!-- -->').trim();
}

// The code's changes since its notes were last committed, or in that commit if
// both changed together. Needs the history: a shallow clone gives nothing useful.
function codeChange(root, source, red) {
  const git = (...args) => execFileSync('git', args, { cwd: root, encoding: 'utf8', maxBuffer: 64 << 20, stdio: ['ignore', 'pipe', 'ignore'] });
  try {
    const last = git('log', '-1', '--format=%H', '--', red).trim();
    if (!last) return null;
    for (const base of [last, `${last}~1`]) {
      const lines = git('diff', '--no-color', '--no-ext-diff', base, '--', source).trimEnd().split('\n');
      if (lines.length > 1) return lines.length > DIFF_LINES ? `${lines.slice(0, DIFF_LINES).join('\n')}\n(${lines.length - DIFF_LINES} more lines: read the file)` : lines.join('\n');
    }
  } catch {
    // Not in git, or no earlier commit.
  }
  return null;
}

module.exports = { Reviewer, codeChange };
