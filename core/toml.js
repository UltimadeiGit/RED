'use strict';
// Just enough TOML for red.toml: tables, strings, numbers, booleans and arrays
// of those on one line.

function parseToml(text) {
  const root = {};
  let table = root;
  text.replace(/\r\n?/g, '\n').split('\n').forEach((raw, i) => {
    const line = stripComment(raw).trim();
    if (!line) return;
    const head = /^\[([A-Za-z0-9_.-]+)\]$/.exec(line);
    if (head) {
      table = root;
      for (const key of head[1].split('.')) table = table[key] ??= {};
      return;
    }
    const kv = /^([A-Za-z0-9_-]+|"[^"]*")\s*=\s*(.+)$/.exec(line);
    if (!kv) throw new Error(`red.toml line ${i + 1}: cannot read '${raw}'`);
    table[kv[1].replace(/^"|"$/g, '')] = value(kv[2].trim(), i + 1);
  });
  return root;
}

function stripComment(line) {
  let quoted = false;
  for (let i = 0; i < line.length; i++) {
    if (line[i] === '"' && line[i - 1] !== '\\') quoted = !quoted;
    if (line[i] === '#' && !quoted) return line.slice(0, i);
  }
  return line;
}

function value(text, line) {
  if (text.startsWith('"')) return JSON.parse(text);
  if (text === 'true' || text === 'false') return text === 'true';
  if (/^-?\d+(\.\d+)?$/.test(text)) return Number(text);
  if (text.startsWith('[')) return JSON.parse(text);
  throw new Error(`red.toml line ${line}: cannot read value '${text}'`);
}

module.exports = { parseToml };
