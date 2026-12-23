'use strict';
// Notes as Markdown for hovers, and as HTML for the panel. Links between notes,
// `[[target|label]]`, become command links in hovers and `red:` links in HTML.

const vscode = require('vscode');
const MarkdownIt = require('markdown-it');
const { LINK } = require('../../core/format');

const md = new MarkdownIt({ html: false, linkify: false, typographer: false });
// Let `red:` links through, which markdown-it would otherwise not know.
const validate = md.validateLink;
md.validateLink = (url) => url.startsWith('red:') || validate(url);

function labelFor(target) {
  const t = target.replace(/^[a-z-]+:(?=[a-z]+:)/, '');
  const m = /^(concept|activity|demo|path):(.+)$/.exec(t);
  if (m) return m[2].replace(/-/g, ' ');
  const [file, id] = t.split('#');
  return id ? `${file.split('/').pop()} › ${id}` : file.split('/').pop();
}

function commandUri(command, args) {
  return `command:${command}?${encodeURIComponent(JSON.stringify(args))}`;
}

function linksToCommands(text, fromKey) {
  return text.replace(LINK, (_, target, label) => {
    const uri = commandUri('red.open', [{ target: target.trim(), from: fromKey }]);
    return `[${escapeLabel(label || labelFor(target.trim()))}](${uri} "${target.trim()}")`;
  });
}

function escapeLabel(s) {
  return s.replace(/[[\]]/g, '\\$&');
}

const KIND_LABEL = {
  overview: 'overview', purpose: 'purpose', runtime: 'what happens', rationale: 'why', invariant: 'invariant',
  usage: 'how to use', pitfall: 'pitfall', subgoals: 'steps',
};

function kindsLine(note) {
  return note.kinds.map((k) => KIND_LABEL[k] || k).join(' · ');
}

// One note in a hover.
function hoverNote(note, { status } = {}) {
  const out = [];
  out.push(`**RED** · \`${note.id}\` · _${kindsLine(note)}_`);
  if (status && status !== 'ok') out.push(`⚠️ _The code here has ${status === 'changed' ? 'changed since this note was written. It may be out of date' : status}._`);
  out.push(linksToCommands(note.parts.main, note.key));
  const extras = [];
  if (note.parts.deeper) extras.push(`[Deeper…](${commandUri('red.showNote', [{ key: note.key }])})`);
  extras.push(`[Open in panel](${commandUri('red.showNote', [{ key: note.key }])})`);
  extras.push(`[Ask the tutor](${commandUri('red.askTutor', [{ key: note.key }])})`);
  if (note.concepts.length) {
    out.push(`Concepts: ${note.concepts.map((c) => `[${c.replace(/-/g, ' ')}](${commandUri('red.open', [{ target: `concept:${c}`, from: note.key }])})`).join(', ')}`);
  }
  out.push(extras.join(' · '));
  return out.join('\n\n');
}

// In place of a note: its prediction activity, asked first.
function hoverPredictFirst(note, activity) {
  return [
    `**RED** · \`${note.id}\` · 🔮 _predict first_`,
    linksToCommands(activity.parts.main, activity.key),
    `[Answer in the panel](${commandUri('red.showNote', [{ key: activity.key }])}) · [Skip: show the note](${commandUri('red.skipActivity', [{ activity: activity.key, then: note.key }])})`,
  ].join('\n\n');
}

function markdownString(text, commands) {
  const s = new vscode.MarkdownString(text);
  s.isTrusted = { enabledCommands: commands };
  s.supportThemeIcons = true;
  return s;
}

// HTML for the panel. Links become `red:` URLs, which the panel's script catches.
function html(text, fromKey) {
  const withLinks = text.replace(LINK, (_, target, label) =>
    `[${escapeLabel(label || labelFor(target.trim()))}](red:${encodeURIComponent(JSON.stringify({ target: target.trim(), from: fromKey }))})`);
  return md.render(withLinks);
}

module.exports = { hoverNote, hoverPredictFirst, markdownString, html, labelFor, kindsLine, commandUri, linksToCommands };
