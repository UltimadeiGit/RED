'use strict';
// Checks an agent's work before it's accepted. Errors go back to the agent to
// fix; warnings are reported. Links that are waiting on work not done yet (a
// file to be annotated later, a concept the linker will write) are warnings
// until the link stage, where they become errors.

const fs = require('fs');
const path = require('path');
const { parse } = require('../format');
const { resolve: resolveAnchor } = require('../anchor');
const { KINDS } = require('../check');

// `deferred(target)`: whether a broken link may wait for a later stage.
function validateRedFile(project, redRel, { deferred = () => false } = {}) {
  const errors = [];
  const warnings = [];
  const abs = path.join(project.root, redRel);
  if (!fs.existsSync(abs)) return { errors: [`${redRel} was not written`], warnings };
  const text = fs.readFileSync(abs, 'utf8');
  const parsed = parse(text, redRel);
  errors.push(...parsed.errors.map((e) => `line ${e.line}: ${e.message}`));
  if (!parsed.notes.length) errors.push(`${redRel} has no notes: each starts with a line "## id"`);
  const sourceRel = redRel.slice(0, -'.red'.length);
  const sourceAbs = path.join(project.root, sourceRel);
  const source = fs.existsSync(sourceAbs) ? fs.readFileSync(sourceAbs, 'utf8') : null;
  if (source !== null) {
    const whole = parsed.notes.filter((n) => n.anchor && n.anchor.whole);
    if (whole.length !== 1) errors.push(`there must be exactly one note with "at: file" (the overview); found ${whole.length}`);
  }
  for (const note of parsed.notes) {
    const where = `note '${note.id}'`;
    if (!/^[a-z0-9][a-z0-9-]*$/.test(note.id)) warnings.push(`${where}: ids should be kebab-case`);
    if (!note.kinds.length) errors.push(`${where} has no "kind:" line`);
    for (const k of note.kinds) if (!KINDS.has(k)) errors.push(`${where}: unknown kind '${k}' (use: ${[...KINDS].join(' ')})`);
    if (!note.parts.main.trim() && !note.kinds.includes('step')) errors.push(`${where} has no text`);
    if (note.anchor) {
      if (source === null) {
        errors.push(`${where} has "at:" but ${sourceRel} doesn't exist; notes in stand-alone .red files aren't anchored`);
      } else if (note.anchor.invalid) {
        errors.push(`${where}: cannot read "at: ${note.anchor.invalid}" (use "at: 12-30", "at: 7" or "at: file")`);
      } else if (!note.anchor.whole) {
        const lines = source.replace(/\r\n?/g, '\n').split('\n').length;
        const st = resolveAnchor({ ...note.anchor, hash: null }, source);
        if (note.anchor.end > lines) errors.push(`${where}: "at: ${note.meta.at}" goes past the end of ${sourceRel} (${lines} lines)`);
        else if (st.status === 'lost') errors.push(`${where}: ${st.reason}`);
        if (!note.anchor.sym) warnings.push(`${where} has no "sym:", so it can't be found again if the code moves far`);
        else {
          const head = source.replace(/\r\n?/g, '\n').split('\n').slice(note.anchor.start - 1, note.anchor.start + 5);
          if (!head.some((l) => l.includes(note.anchor.sym))) {
            errors.push(`${where}: sym '${note.anchor.sym}' is not in the first lines of ${note.meta.at}; the range or the sym is wrong`);
          }
        }
      }
    }
    for (const link of note.links) {
      const r = project.resolve(link.target, { ...note, file: redRel, project });
      if (!r.error) continue;
      const msg = `${where}: link [[${link.target}]] goes nowhere (${r.error})`;
      (deferred(link.target) ? warnings : errors).push(msg);
    }
  }
  return { errors, warnings };
}

// Which broken links may wait: concepts and activities are written by later
// stages, and files still to be annotated will get notes.
// The stage that writes each kind of note: links to it may wait until then.
const ORDER = ['seed', 'verify', 'link', 'activities', 'path', 'demos', 'final'];
const MADE_IN = { concept: 'link', activity: 'activities', path: 'path', demo: 'demos' };

function deferrals({ laterFiles = [], stage }) {
  const later = new Set(laterFiles);
  return (target) => {
    if (stage === 'final') return false;
    const t = target.replace(/^[a-z0-9_-]+:(?=[a-z]+:)/i, '');
    const kind = /^(concept|activity|demo|path):/.exec(t);
    if (kind) return ORDER.indexOf(stage) < ORDER.indexOf(MADE_IN[kind[1]]);
    const file = t.replace(/^[a-z0-9_-]+:/i, '').split('#')[0].replace(/\.red$/, '');
    return later.has(file) || [...later].some((f) => f.endsWith(`/${file}`) || file.endsWith(f));
  };
}

function feedback(result, what) {
  if (!result.errors.length) return '';
  return `## Your last attempt at this task had problems\n\n${what} was checked by RED and these must be fixed:\n\n${result.errors.map((e) => `- ${e}`).join('\n')}\n\nRead the file as it is now, fix these, and keep what was right.`;
}

module.exports = { validateRedFile, deferrals, feedback };
