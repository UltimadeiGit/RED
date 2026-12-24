'use strict';
// Builds each task's prompts: a system prompt of what doesn't change between
// tasks of a stage (how the job works, the format, the role's guide, examples of
// the standard expected), and the task itself.

const fs = require('fs');
const path = require('path');

const DIR = path.join(__dirname, '..', '..', 'prompts');
const read = (rel) => fs.readFileSync(path.join(DIR, rel), 'utf8').trim();

const STAGES = {
  plan: { guides: [], examples: [] },
  seed: { guides: ['author-seed.md'], examples: ['1-code-notes.md', '2-other-language.md'] },
  verify: { guides: ['verifier.md', 'author-seed.md'], examples: ['1-code-notes.md'] },
  link: { guides: ['linker.md'], examples: ['3-concepts.md', '1-code-notes.md'] },
  activities: { guides: ['activity-designer.md'], examples: ['4-activities.md'] },
  path: { guides: ['path-curator.md'], examples: ['5-path.md'] },
  demos: { guides: ['demo-builder.md'], examples: [] },
  review: { guides: ['review-change.md', 'author-seed.md'], examples: ['1-code-notes.md'] },
};

function system(stage) {
  const s = STAGES[stage];
  const parts = [read('generate/common.md'), read('../docs/FORMAT.md')];
  for (const g of s.guides) parts.push(`# The guide for this role\n\n${read(g)}`);
  if (s.examples.length) {
    parts.push('# Examples of the standard expected\n\nThese come from a different, invented codebase. Copy their depth, tone and shape, not their content.');
    for (const e of s.examples) parts.push(read(`examples/${e}`));
  }
  return parts.join('\n\n---\n\n');
}

function task(stage, vars) {
  return read(`generate/${stage}.md`).replace(/\{\{(\w+)\}\}/g, (_, k) => (vars[k] === undefined ? `{{${k}}}` : String(vars[k])));
}

module.exports = { system, task, STAGES };
