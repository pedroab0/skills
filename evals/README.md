# Agent Evals

Three layers, cheapest first. Put each check in the cheapest layer that can catch the problem.

| Layer | Answers | Cost | Run |
| :--- | :--- | :--- | :--- |
| `test/test_token_budget.js` | Did a skill or its script output grow? | Free | `npm test` |
| `evals/cases/trigger-*` | Does the right skill fire, and only that one? | About a cent per case on a small model | `npm run evals -- --case 'trigger-*'` |
| `evals/cases/*` (the rest) | Is the result right once the skill is used, and at what token cost? | A few cents per case on a small model | `npm run evals` |

What a script does on its own (parsing, exit codes, overwriting files) belongs in its unit tests, not here.

## How it works

Cases run on [`claude plugin eval`](https://code.claude.com/docs/en/plugin-evals), which ships with Claude Code. `.claude-plugin/plugin.json` points it at the four skill folders and at `evals/cases/`. Each run gets an empty workspace, none of your own settings or skills, and no Figma token or network.

- `cases/<name>/case.yaml`: prompt, limits and graders. Graders are deterministic (file content, files created, tools called). No model grades another model.
- `cases/<name>/fixture.sh`: same two lines everywhere; it asks `fixtures/workspace.js` for the case's starting files.
- `fixtures/workspace.js`: builds them. Figma specs start as raw API nodes and go through the current `pruneFigmaNode`, so a change in the extractor reaches every case without editing fixtures.

Trigger prompts never name a skill. The other prompts do, so a skill that fails to fire does not hide how good its instructions are.

## Comparing a change

```bash
npm run evals:check                                                       # free: loads every case, runs none
npm run evals -- --model haiku --runs 3 --max-cost-usd 3 --output-dir /tmp/before
# ...edit the skill...
npm run evals -- --model haiku --runs 3 --max-cost-usd 3 --output-dir /tmp/after
node evals/report.js /tmp/before /tmp/after                               # score, turns, cost and tokens per case
```

`evals:check` always exits 2 (its budget is $0), so read the output: a `✗` line is a case that will not load, a `⚠` line a grader that cannot pass. A misspelled key under `execution:` is ignored without a message.

Add `--ablation with-without` to a single run, and `report.js` compares no skills with skills. Read that comparison only where both sides can pass: `extract-no-token`, `meta-greenfield` and `meta-credentials` check files and commands that only the skill defines, so they score near zero without it.

Keep a change when the score holds or rises and tokens fall. One run is an anecdote: use at least 3 runs before believing a difference, and repeat the check on a larger model before a release.

`npm run evals` allows Bash, Write and Edit inside the sandbox and runs the fixture scripts as you. Results stay local (`--no-publish`). On macOS the sandbox may block the Xcode `git` shim; agents then read `.git/config` directly.

## Not covered

Cases have no network, so no case fetches a real design. `test/test_fetch_network.js` covers the fetchers against a local server that cuts connections, redirects and answers 429. What an agent does after a successful fetch is the same as with a local spec.
