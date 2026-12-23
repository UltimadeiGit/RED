'use strict';
// What RED knows about the learner: kept on their machine, never committed.
//   ~/.red/profile.md              their background, in their own words
//   ~/.red/learner/<project>.json  what they've seen, predicted, done, and what
//                                  the tutor has noticed

const fs = require('fs');
const path = require('path');
const { HOME } = require('./sandbox');

const PROFILE = path.join(HOME, 'profile.md');

const PROFILE_TEMPLATE = `# About me (for RED's tutor)

<!-- The tutor reads this before every answer. Say what you already know, so it
can build on it and skip what you don't need. A few lines is plenty. -->

Languages and engines I know well:

New to me:

How I like to learn (e.g. "make me work it out", "give me the answer, then quiz me"):
`;

function readProfile() {
  return fs.existsSync(PROFILE) ? fs.readFileSync(PROFILE, 'utf8') : '';
}

function ensureProfile() {
  if (!fs.existsSync(PROFILE)) {
    fs.mkdirSync(HOME, { recursive: true });
    fs.writeFileSync(PROFILE, PROFILE_TEMPLATE);
  }
  return PROFILE;
}

class Learner {
  constructor(projectName) {
    this.file = path.join(HOME, 'learner', `${projectName}.json`);
    this.data = { seen: {}, activities: {}, steps: {}, observations: [] };
    if (fs.existsSync(this.file)) {
      try {
        Object.assign(this.data, JSON.parse(fs.readFileSync(this.file, 'utf8')));
      } catch {
        // A damaged record is started again rather than stopping RED.
      }
    }
  }

  save() {
    fs.mkdirSync(path.dirname(this.file), { recursive: true });
    fs.writeFileSync(this.file, JSON.stringify(this.data, null, 2));
  }

  see(key) {
    this.data.seen[key] = (this.data.seen[key] || 0) + 1;
    this.save();
  }

  activity(key) {
    return this.data.activities[key] || { status: 'new', attempts: [] };
  }

  // status: 'attempted' (a prediction or answer given), 'revealed', 'passed', 'skipped'
  record(key, status, attempt) {
    const a = this.activity(key);
    a.status = status;
    if (attempt) a.attempts.push({ at: new Date().toISOString(), text: attempt });
    this.data.activities[key] = a;
    this.save();
  }

  hasAttempted(key) {
    return ['attempted', 'revealed', 'passed', 'skipped'].includes(this.activity(key).status);
  }

  completeStep(key, done = true) {
    if (done) this.data.steps[key] = new Date().toISOString();
    else delete this.data.steps[key];
    this.save();
  }

  observe(text) {
    this.data.observations.push({ at: new Date().toISOString(), text });
    this.data.observations = this.data.observations.slice(-40);
    this.save();
  }

  summary() {
    const acts = Object.entries(this.data.activities);
    const lines = [];
    const steps = Object.keys(this.data.steps);
    if (steps.length) lines.push(`Path steps completed: ${steps.map(short).join(', ')}`);
    for (const [k, a] of acts) {
      const last = a.attempts[a.attempts.length - 1];
      lines.push(`Activity ${short(k)}: ${a.status}${last ? `; their last answer: "${clip(last.text, 300)}"` : ''}`);
    }
    if (this.data.observations.length) {
      lines.push('Earlier observations by the tutor:');
      for (const o of this.data.observations.slice(-10)) lines.push(`- ${o.text}`);
    }
    return lines.join('\n');
  }
}

function short(key) {
  return key.replace(/^[^:]+:/, '');
}

function clip(text, n) {
  return text.length > n ? `${text.slice(0, n)}...` : text;
}

module.exports = { Learner, readProfile, ensureProfile, PROFILE };
