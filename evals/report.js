#!/usr/bin/env node
'use strict';

// Prints score, turns, cost and tokens per case from `claude plugin eval` results.
// Two folders: before -> after. One folder run with --ablation with-without: without skills -> with skills.
//   node evals/report.js <results-dir> [<after-results-dir>]
// Tokens come from the kept traces, so run the evals with --keep-temp and report before the temp folder is cleaned.

const fs = require('fs');
const path = require('path');

const mean = (xs) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : NaN);

function traceTokens(tracePath) {
  if (!tracePath || !fs.existsSync(tracePath)) return NaN;
  const events = fs.readFileSync(tracePath, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l));
  const result = events.reverse().find((e) => e.type === 'result');
  const u = result && result.usage;
  if (!u) return NaN;
  return (u.input_tokens || 0) + (u.cache_creation_input_tokens || 0) + (u.cache_read_input_tokens || 0) + (u.output_tokens || 0);
}

// A run cut short by a rate limit or a crash scores 0 without saying anything about the skill, so it is
// counted in its own column instead of averaged. Running out of turns is the agent's own result and stays in.
const aborted = (run) => Boolean(run.error) && !/maximum number of turns/.test(run.error);

function load(dir, arm = 'with') {
  const { cases } = JSON.parse(fs.readFileSync(path.join(dir, 'aggregate-result.json'), 'utf8'));
  return new Map(cases.filter((c) => c.arms[arm]).map((c) => {
    const runs = c.arms[arm].filter((r) => !aborted(r));
    const failed = new Set(runs.flatMap((r) => r.graders.filter((g) => !g.passed).map((g) => g.name)));
    return [c.name, {
      score: mean(runs.map((r) => r.score)),
      turns: mean(runs.map((r) => r.turns)),
      cost: mean(runs.map((r) => r.costUsd)),
      tokens: mean(runs.map((r) => traceTokens(r.tracePath))),
      failed: [...failed],
      runs: `${runs.length}/${c.arms[arm].length}`,
    }];
  }));
}

const FORMAT = {
  score: (x) => x.toFixed(2),
  turns: (x) => x.toFixed(1),
  cost: (x) => `$${x.toFixed(3)}`,
  tokens: (x) => `${Math.round(x / 1000)}k`,
};

function report(before, after) {
  const show = (row, key) => (!row || Number.isNaN(row[key]) ? '—' : FORMAT[key](row[key]));
  const names = [...new Set([...before.keys(), ...(after ? after.keys() : [])])].sort();
  const lines = ['| Case | Completed runs | Score | Turns | Cost | Tokens | Failed checks |', '|---|---|---|---|---|---|---|'];
  for (const name of names) {
    const a = before.get(name);
    const b = after && after.get(name);
    const cells = Object.keys(FORMAT).map((k) => (after ? `${show(a, k)} -> ${show(b, k)}` : show(a, k)));
    const latest = after ? b : a;
    const runs = after ? `${a ? a.runs : '—'} -> ${b ? b.runs : '—'}` : a.runs;
    lines.push(`| ${name} | ${runs} | ${cells.join(' | ')} | ${latest ? latest.failed.join(', ') : ''} |`);
  }
  return lines.join('\n');
}

if (require.main === module) {
  const [before, after] = process.argv.slice(2);
  if (!before) {
    console.error('Usage: node evals/report.js <results-dir> [<after-results-dir>]');
    process.exit(1);
  }
  const without = after ? null : load(before, 'without');
  console.log(without && without.size ? report(without, load(before)) : report(load(before), after ? load(after) : null));
}

module.exports = { load, report };
