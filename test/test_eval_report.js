const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { load, report } = require('../evals/report.js');

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'eval-report-'));
try {
  const tracePath = path.join(dir, 'trace.jsonl');
  fs.writeFileSync(tracePath, `${JSON.stringify({ type: 'result', usage: { input_tokens: 1000, cache_read_input_tokens: 8000, output_tokens: 1000 } })}\n`);
  const run = (score, extra = {}) => ({ score, turns: 4, costUsd: 0.02, tracePath, graders: [{ name: 'check', passed: score === 1 }], ...extra });
  const limited = { score: 0, turns: 1, costUsd: 0, graders: [], error: "exit 1: You've hit your 5-hour limit" };
  fs.writeFileSync(path.join(dir, 'aggregate-result.json'), JSON.stringify({
    cases: [
      { name: 'mixed', arms: { with: [run(1), limited], without: [run(0, { error: 'exit 1: Reached maximum number of turns (5)' })] } },
      { name: 'never-ran', arms: { with: [limited] } },
    ],
  }));

  const table = report(load(dir));
  assert.ok(table.includes('| mixed | 1/2 | 1.00 | 4.0 | $0.020 | 10k |  |'), 'a rate-limited run is counted but not averaged');
  assert.ok(table.includes('| never-ran | 0/1 | — | — | — | — |  |'), 'a case with no completed run has no score');
  const compared = report(load(dir, 'without'), load(dir));
  assert.ok(compared.includes('| mixed | 1/1 -> 1/2 | 0.00 -> 1.00 |'), 'running out of turns still counts as a result');
} finally {
  fs.rmSync(dir, { recursive: true, force: true });
}
console.log('Results: eval report tests passed.');
