# AGENTS.md — {{name}} (Global Rules)

> This file defines GLOBAL rules. Each subrepo has its own `AGENTS.md`
> with local commands and exceptions. **Precedence: the AGENTS.md closest to the edited file wins.**

## Workspace Map
Source of truth: `repos.json` (ports, categories, verification commands).

<!-- repos:start (generated from repos.json; run the skill's script again to refresh) -->
{{repos}}
<!-- repos:end -->

## Scope Boundaries
- Do not modify files outside the scope of the requested task.
- Never commit secrets (`.env`, keys, tokens).
- Never use relative imports across repository boundaries (`../../libs/...`); use versioned packages.
- Contract changes must follow Expand/Contract: never break consumers in a single step.

## Language
- Code and comments in English. Documentation and PRs in the language requested by the user.

## Architecture (Reference — subrepos may specialize)
- Unidirectional dependency flow: Domain ← Application ← Infrastructure ← Presentation.

## File Size Limits (Reference)
| File Type | Limit (lines) | Action if exceeded |
| :--- | :---: | :--- |
| Entity / Model | ≤ 150 | Extract Value Objects, split aggregates |
| Use Case / Service | ≤ 100 | Decompose into smaller steps |
| Controller / Handler | ≤ 150 | Extract DTOs, split routes |
| Repository | ≤ 200 | Extract query helpers |
| UI Component | ≤ 200 | Extract sub-components |
| Page / Screen | ≤ 100 | Move logic to hooks or services |
| Hook | ≤ 80 | Extract logic to services |

## DRY
Before creating any function, entity, hook, or component:
1. Search (`grep`/`glob`) for identical names or similar functionality across the workspace.
2. If something similar exists, reuse it or ask the developer whether to consolidate.

## Separation of Concerns (Examples)
- Backend: controllers/handlers use only DTOs and use cases; entities never import infrastructure (ORM, HTTP).
- Frontend: pages perform no direct API calls or business calculations; components with more than 3 effects or 8 props must be decomposed.

## Pre-Commit Verification (MANDATORY)
Before finishing any task, run the `lint`, `typecheck`, and `test` commands defined
in the modified subrepo's `AGENTS.md` (mirrored in the `checks` field of `repos.json`).
Criteria: **0 errors and 0 regressions**. No test may be removed without authorization.

## Git
- Conventional commits: `feat(<scope>): <description>`, `fix(<scope>): <description>`.
- **Git root**: each subrepo is an independent repository. Commit inside the subrepo root.
  The workspace root only versions its own files (`repos.json`, `docs/`, `specs/`, ...).
- Cross-repo feature branches use the spec ID: `feat/SPEC-042-<description>`.
