'use strict';
// Keeping notes attached to the code they describe as that code moves and changes.
//
// A note records the lines it covers, an optional `sym` (text found on its first
// line, such as `fn split` or `class Parser`), and a hash of those lines with all
// whitespace removed. Whitespace is ignored so reformatting is never a change.

const crypto = require('crypto');

function normalise(lines) {
  return lines.join('').replace(/\s+/g, '');
}

function hashLines(lines) {
  return crypto.createHash('sha256').update(normalise(lines)).digest('hex').slice(0, 12);
}

function splitSource(text) {
  return text.replace(/\r\n?/g, '\n').split('\n');
}

function hashFile(text) {
  return hashLines(splitSource(text));
}

// Where the note's code is now. Statuses:
//   ok       the lines are where the note says, unchanged
//   moved    found unchanged elsewhere (or reflowed); `red fix` updates `at`
//   new      no hash yet; `red stamp` records one
//   changed  the code was edited; a person or agent must review the note
//   lost     the code can no longer be found
function resolve(anchor, source) {
  const lines = splitSource(source);
  if (anchor.invalid) return { status: 'lost', reason: `cannot read 'at: ${anchor.invalid}'` };
  if (anchor.whole) {
    const hash = hashLines(lines);
    if (!anchor.hash) return { status: 'new', hash };
    return { status: hash === anchor.hash ? 'ok' : 'changed', hash, start: 1, end: lines.length };
  }
  const length = anchor.end - anchor.start + 1;
  const window = (s, n) => lines.slice(s - 1, s - 1 + n);
  const inRange = anchor.end <= lines.length;
  if (!anchor.hash) {
    if (!inRange) return { status: 'lost', reason: 'lines past the end of the file' };
    return { status: 'new', start: anchor.start, end: anchor.end, hash: hashLines(window(anchor.start, length)) };
  }
  if (inRange && hashLines(window(anchor.start, length)) === anchor.hash) {
    return symOk(anchor, lines) ? { status: 'ok', start: anchor.start, end: anchor.end, hash: anchor.hash }
      : { status: 'ok', start: anchor.start, end: anchor.end, hash: anchor.hash, warning: `sym '${anchor.sym}' is not near line ${anchor.start}` };
  }
  // Unchanged but somewhere else, perhaps reflowed onto a few more or fewer lines.
  const starts = candidateStarts(anchor, lines);
  // Same length first, nearest first; only then a few lines more or fewer.
  let best = null;
  for (let d = 0; d <= 4 && !best; d++) {
    for (const s of starts) {
      for (const n of d === 0 ? [length] : [length - d, length + d]) {
        if (n < 1 || s - 1 + n > lines.length) continue;
        if (hashLines(window(s, n)) === anchor.hash) {
          best = { start: s, end: s + n - 1 };
          break;
        }
      }
      if (best) break;
    }
  }
  if (best) {
    // Blank lines don't change the hash, so don't let them pad the range.
    while (best.start < best.end && !lines[best.start - 1].trim()) best.start++;
    while (best.end > best.start && !lines[best.end - 1].trim()) best.end--;
    return { status: 'moved', start: best.start, end: best.end, hash: anchor.hash };
  }
  // Edited. If the symbol is still there, that is where the note now belongs.
  if (anchor.sym) {
    let at = nearestSym(anchor, lines);
    if (at === null) return { status: 'lost', reason: `neither the code nor '${anchor.sym}' can be found` };
    // Take in the comments and attributes just above it, as the note did before.
    while (at > 1 && /^\s*(\/\/|#\[|\/\*|\*)/.test(lines[at - 2])) at--;
    const end = Math.min(lines.length, at + length - 1);
    return { status: 'changed', start: at, end, hash: hashLines(window(at, end - at + 1)) };
  }
  if (!inRange) return { status: 'lost', reason: 'lines past the end of the file' };
  return { status: 'changed', start: anchor.start, end: anchor.end, hash: hashLines(window(anchor.start, length)) };
}

// A range may begin with doc comments or attributes, so the symbol only has to
// be near its start.
const SYM_REACH = 6;
function symOk(anchor, lines) {
  if (!anchor.sym) return true;
  const head = lines.slice(anchor.start - 1, Math.min(anchor.end, anchor.start - 1 + SYM_REACH));
  return head.some((l) => l.includes(anchor.sym));
}

function candidateStarts(anchor, lines) {
  if (anchor.sym) {
    const found = new Set();
    lines.forEach((l, i) => {
      if (!l.includes(anchor.sym)) return;
      for (let k = 0; k < SYM_REACH; k++) if (i + 1 - k >= 1) found.add(i + 1 - k);
    });
    if (found.size) return [...found].sort((a, b) => Math.abs(a - anchor.start) - Math.abs(b - anchor.start));
  }
  const all = lines.map((_, i) => i + 1);
  return all.sort((a, b) => Math.abs(a - anchor.start) - Math.abs(b - anchor.start));
}

function nearestSym(anchor, lines) {
  let best = null;
  lines.forEach((l, i) => {
    if (!l.includes(anchor.sym)) return;
    if (best === null || Math.abs(i + 1 - anchor.start) < Math.abs(best - anchor.start)) best = i + 1;
  });
  return best;
}

module.exports = { resolve, hashLines, hashFile, splitSource, normalise };
