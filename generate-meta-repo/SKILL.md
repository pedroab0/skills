---
name: generate-meta-repo
description: 'Generates, updates, and maintains a Manifest-based Multi-root Workspace (Meta-Repo) from user-provided repositories, files, architectural guidelines, or organizational context. Produces and synchronizes the declarative manifest (repos.json), zero-dependency Node.js orchestration scripts (bootstrap, service runner, CLI installer, manifest validator), Makefile, Docker Compose dev stack, multi-root IDE workspace (*.code-workspace), and layered AI governance files (AGENTS.md, CLAUDE.md, README.md). Use when the user wants to clone or run several repositories from one folder, or to create, update, or add/remove repositories and services in a meta-repo or multi-root workspace.'
---

# Generate Meta-Repo (Manifest-Based Multi-Root Workspace)

Scaffolds a production-ready **Meta-Repo** from scratch or **evolves an existing Meta-Repo** without `git submodule` fragility. Requires Node.js >= 22 for the generated `.mjs` scripts (zero external dependencies).

You decide what goes into `repos.json` and `docker-compose.dev.yml`. `copy_templates.js` writes everything else from them, so never type those files yourself.

| File | When to read it |
| :--- | :--- |
| [blueprint.md](blueprint.md) | Before you write `repos.json` or Docker Compose: fields, samples, infrastructure repositories, script flags. |
| [reference.md](reference.md) | Only if asked: is a meta-repo the right choice, a subrepo `AGENTS.md`, optional commands, Windows. |

## Workflow

Copy this checklist and track your progress:

```
Meta-Repo Progress:
- [ ] 1. Inspect the folder and the repositories
- [ ] 2. Write repos.json and docker-compose.dev.yml
- [ ] 3. Generate the rest with the script
- [ ] 4. Adapt what the script cannot know
- [ ] 5. Validate, then clone or move the repositories
```

**1. Inspect.** With a `repos.json`, the workspace exists: read it and `docker-compose.dev.yml`, edit only what the request needs, and keep every custom rule and target. Read the other files only if step 3 prints `[KEEP]` for them. For clones already on disk, take `remote`, `branch`, `stack`, `port`, `dev` and `checks` from `git -C <path> remote get-url origin`, lockfiles, scripts, `Dockerfile` and `.env.example`. Never copy a user or token out of a remote URL.

**2. Write `repos.json` and `docker-compose.dev.yml`** as [blueprint.md](blueprint.md) shows. Infer the workspace `name` and the CLI `alias`, or ask. Give each repository a short `role`: it goes into the map that agents read. Without containers, skip Docker Compose.

**3. Generate the rest.** Run it as its own command:

```bash
node "<skill-dir>/scripts/copy_templates.js" "<workspace>"
```

It copies the `scripts/*.mjs` and the CI workflow, and writes `.gitignore`, `Makefile`, `README.md`, `AGENTS.md`, `CLAUDE.md`, `<alias>.code-workspace`, `docs/` and `specs/`. Existing files are kept. Act on what it prints:

- `[MERGE]`: the file had the team's own text, which is intact, and ours was added below it. Read it once and join sections that now repeat, without dropping a rule.
- `[SYNC]`: only the block between `repos:start` and `repos:end` was refreshed. Never edit inside it: change `repos.json` and run the script again.
- `[KEEP]`: a file without that block, from an older version or from the team. Edit by hand what the line says.
- `[TODO]`: do what it says.

**4. Adapt only what the script cannot know**, and only if it applies: the formatter and extensions the repositories really use in the editor file, and rules the user gave you in `AGENTS.md`. The script and step 5 already check the generated files, so do not reread them.

**5. Validate and populate.**

1. Run `node scripts/check-manifest.mjs && node scripts/bootstrap.mjs --all --dry-run` in the workspace and fix every failure. It compares `repos.json` with `.gitignore`, Docker Compose, the README ports and the editor folders.
2. Move (`mv`) approved local clones into their `path`, keeping `.env`, `node_modules` and uncommitted work, or run `make bootstrap` when the user wants the clones.
3. Tell the user to run `make setup-cli` for the `<alias>` command (it edits their shell file, so run it only if they approve), and to open the `.code-workspace` file, never `code .`.

## Guardrails

- Never use `git submodule`, never put one Git repository inside another, and never commit project code into the meta-repo.
- Never use `--force` on the script unless the user asks to upgrade it: it replaces customized scripts.
- `scripts/*.mjs` use Node.js built-ins only. Never retype them from memory.

## Resolving `<skill-dir>`

Substitute `<skill-dir>` with the directory where this skill is installed, keeping double quotes around the script path (Windows/macOS/Linux):

- **Standard skills (`SKILL.md`)**: the parent directory of this `SKILL.md` file.
- **Cursor rule (`.cursor/rules/generate-meta-repo.mdc`)**: the sibling `.cursor/skills/generate-meta-repo` directory.
