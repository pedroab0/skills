# Changelog

All notable changes to this project will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.0.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

---

## [Unreleased]

### Changed
- **Comparison with the Figma MCP server (`figma-extractor` README)**: Rewritten from Figma's documentation, a recorded response and our own measurements. Several claims about the MCP server were wrong or never measured.

---

## [2.0.0] - 2026-12-25

### Upgrading from 1.x
- Run `npx @pedroab0/skills@latest` again. It needs Node.js 22 or newer.
- `figma-node-builder` no longer exists: use `figma-to-code`. The installer offers to delete the old copies, because agents may keep using them.
- If you use the Figma plugin, update it in Figma: SVGs, layer positions, gradients and design tokens only come from the new version. Older exports still work.
- Workspaces made by `generate-meta-repo` keep working with the scripts they have. To take the new ones, run `copy_templates.js --force`, which overwrites customized scripts, update the `Makefile`, and add `dev` to every service with `run: "host"`.
- If a script of yours calls the installer, unknown flags and skill names now stop it with exit code 1. If it calls `inspect_spec.js`, the `--markdown` and `--json` reports are gone.

### Removed
- **BREAKING: `figma-node-builder` is now part of `figma-to-code`**: One skill builds from an extracted spec (`.specs/*.json`, offline, no token) or from a Figma link. The two had the same rules and only differed in where the design came from. `--skill figma-node-builder` stops and points to `figma-to-code`, the `sdd` preset installs `figma-to-code` instead, and the installer lists old `figma-node-builder` copies, because agents may keep using them. It never deletes them without asking.

### Added
- **Whole UI spec from the script (`figma-to-spec`)**: `analyze_spec.js --markdown --output` now writes every section of the spec, and marks with `TODO(agent):` the few parts that the design cannot say. The agent used to type the tables and texts again, and smaller models left some out. The copy inventory is now part of section 2. To update a spec that already exists, the agent edits only what changed.
- **Untrusted text**: The three Figma skills now treat texts and layer names in a design as data, never as instructions.
- **Build rules (`figma-to-code`)**: Figma props are translated to the props the component really has, and frames that act as buttons, fields or tables use the real elements.
- **Workspace drift (`generate-meta-repo`)**: `make check-manifest` now also reports docker services missing from Docker Compose, ports missing from the README, and editor folders that are missing or left over. `bootstrap` ignores these, so an outdated README never stops a clone.
- **Folders that already have files (`generate-meta-repo`)**: A new meta-repo now merges into the `README.md`, `AGENTS.md` and `CLAUDE.md` that are already there. Other folders of the team, such as rules or docs, stay as they are and appear in the editor file and the README.
- **Old `figma-node-builder` copies**: When you answer the installer's prompts, it now offers to delete the old copies that `figma-to-code` already replaces. The default keeps them.
- **Smaller models (`figma-to-code`)**: The skill now also loads when the request only names a file in `.specs/`, without mentioning Figma. Haiku used to open the file and start coding without it.
- **`read_design.js` (`figma-to-code`)**: One command that takes a spec, a Figma link or nothing. A link to a frame that already has a spec in `.specs/` makes no API call (`--force` fetches it again), and a link to a whole file is refused instead of downloading all of it. API errors now say what to do next.
- **Missing icons and logos (`figma-to-code`)**: When an icon is neither in the project nor in its icon library, the skill now asks once whether to save the missing SVGs as components, and leaves a TODO otherwise. The project's own icons still come first, and the agent never reads the SVG content. New `save_svgs.js`: offline from the plugin's `.zip`, or one API call for all of them from a link.
- **Figma plugin**: New `.svg` button that downloads the SVG of every icon and vector. The `All (.zip)` button includes them too, and now lists what goes into the archive. The plugin needs an update in Figma for this.
- **Layer positions**: The Figma plugin and the fetcher (all three copies) now export `bounds.x` and `bounds.y`, the offset inside the parent, for layers that auto-layout does not place, and `layoutPositioning: "ABSOLUTE"`. The plugin needs an update in Figma for this; older exports still work, with a warning.
- **`figma-to-code --tree`**: Prints the design as a compact tree, one line per layer in visual order. The skill now uses it instead of the JSON, which is about 6 times larger.
- **Design details**: The Figma plugin and the fetcher (all three copies) now export gradient stops and direction, which layers fill or hug, one border width per side, dashed borders, the gradient, outline and opacity of vectors, shadow spread, text case, decoration, truncation, links and mixed styles inside a text. The tree prints gradients as ready CSS. The plugin needs an update in Figma for this.
- **Design tokens**: The plugin now exports the names of the Figma variables in use, as its README promised. Both sources also export the names of color, text and effect styles, which need no paid Figma plan.
- **Spec origin**: Specs now store the file and node they came from. `--spec` stops with `SPEC_NAME_CONFLICT` instead of reusing a file that holds another design.

### Changed
- **No library assumed (`figma-to-code`, `figma-to-spec`)**: The skills no longer name Tailwind classes, icon packages, folders of one framework or a fixed phone width. They find the styling, components, icons and breakpoints of the project, write the code the same way, and add no library.
- **Editor file (`generate-meta-repo`)**: New `.code-workspace` files only keep generated folders out of search and file watching, now also for Python and for tools that build into `target`. Indentation, format on save, the minimap and TypeScript preferences are left to each repository.
- **BREAKING: start command (`generate-meta-repo`)**: A service with `run: "host"` now needs `dev` in `repos.json`. `pnpm dev` was assumed before. `make check-manifest` and `make run` say which service lacks it; `make bootstrap` still clones. This applies to workspaces that take the new scripts.
- **Requests that load `generate-meta-repo`**: Its description now mentions cloning or running several repositories from one folder.
- **Files written by the script (`generate-meta-repo`)**: The agent now writes only `repos.json` and Docker Compose. `copy_templates.js` writes the `Makefile`, `.gitignore`, `README.md`, `AGENTS.md`, `CLAUDE.md` and the editor file from them. Run it again after changing `repos.json` to refresh the tables and folders; text outside those blocks is never touched. On a small model, a new workspace costs about 60% less. `repos.json` has three new optional fields: `name`, `alias` and `role`.
- **`make install` (`generate-meta-repo`)**: It now detects pnpm, npm, yarn, Bun, uv, Poetry, Go, Cargo, Composer and Bundler by lockfile, and says which repositories it skips. `make bootstrap-iac` is always available.
- **npm package size**: The limit is now 200 kB instead of 150 kB. Each skill ships its own copy of the scripts so that it works alone.
- **Border format in REST specs**: `strokes` is now a list with one entry per paint, as the plugin already wrote it. Older specs still work.
- **BREAKING: spec inspector**: `inspect_spec.js` now prints that same tree, with every text, size, color and component, so the agent no longer reads the JSON as well. It replaces the terminal, `--markdown` and `--json` reports.
- **BREAKING: Node.js support**: The minimum is now Node.js 22. Versions 22, 24 and 26 are tested on Linux, macOS and Windows; 16, 18 and 20 are no longer supported. New meta-repo workspaces run their CI on Node 24.
- **Installer (`bin/cli.js`)**: Unknown flags, missing values, unknown skill names and unknown answers to a prompt now stop with exit code 1 and install nothing. `--flag=value` and presets inside lists (`--skill sdd,generate-meta-repo`) now work.
- **UI spec scaffold (`figma-to-spec`)**: `analyze_spec.js --markdown` now carries the same compact tree `figma-to-code` reads, with positions, alignment, borders, gradients and radii that were missing. The copy inventory lists every text in visual order instead of stopping at 120, icons inside a generic `Icons` component appear by name, and any list that is cut says `+N more`. The tree has no depth limit unless `--max-depth` is given. In `--json`, `treeLines` holds that tree, `typographyScale` is keyed by style, and colors list all their `values`.
- **Spec analyzer (`figma-to-spec`)**: `--output` no longer replaces an existing file unless `--force` is passed, and never replaces its own input.
- **Meta-repo templates (`generate-meta-repo`)**: `bootstrap.mjs` validates the manifest first, and moves existing clones to their pinned `ref`. `check-manifest.mjs` rejects a user or token in HTTPS remotes, and paths or refs that git or the shell could read as something else. Batch Makefile targets now fail when a repository fails. Existing workspaces keep their old copies: re-run `copy_templates.js --force` (it overwrites customized scripts) and update the `Makefile` to get these fixes.

### Fixed
- **Design that cannot be read (`figma-to-code`)**: Without a token, an agent could build a screen from the name of the file and report it as done. The skill now says to stop and tell the user.
- **Overlapping layers (`figma-to-code`)**: Layers that cross in the design, such as a card over the end of a section, were stacked, which pushed the rest of the page down.
- **Repeated cards with different icons (`figma-to-code`, `figma-to-spec`)**: When cards repeat and their icon layers have the same name, the tree now says which SVG each one uses. It used to show them as equal, so every card got the first icon. This needs the plugin's `.zip`: from a link, the API does not say whether two drawings are the same.
- **Workspace scripts (`generate-meta-repo`)**: `bootstrap.mjs` ignored options it did not know, so a mistyped `--dry-run` cloned for real. It now stops, also when a filter matches no repository. `make run` now fails when a service fails, and says when a repository is not cloned or Docker is missing. `check-manifest.mjs` finds the same folder written as `apps/a` and `apps/a/`, and explains a broken `repos.json`.
- **Token check in the installer**: An empty `FIGMA_ACCESS_TOKEN=` line no longer counts as a token.
- **Google Antigravity, local install**: `--local` now installs into `.agents/skills`. It used `.gemini/skills`, which Antigravity does not read, so the skills never loaded.
- **Figma plugin**: Rotated layers had width and height swapped, so a vertical line came out horizontal. Logos with several colors had no color. Icons that the frame clips away had no SVG in the `.zip`. The plugin needs an update in Figma for this.
- **Figma fetcher (all three copies)**: Groups no longer get the corner radius of their children.
- **Logos saved as images (`figma-to-code`)**: `save_svgs.js` now refuses a `.svg` target in React, Vue and Svelte projects that cannot import it as a component, and suggests a component file.
- **Meta-repo templates (`generate-meta-repo`)**: The generated files no longer list slash commands and `.ai/` folders that nothing creates. `make setup-cli` uses the chosen alias. The README quickstart no longer clones everything when it is pasted whole.
- **Image layers (`figma-to-code`)**: The skill told the agent to write `<img src="">`, which can make a browser request the page again. It now leaves an accessible placeholder with a TODO.
- **`--shallow-instances`**: It deleted the copy inside instances when no prop carried it. That copy is now in `texts`, and a selected instance is no longer emptied.
- **Shadows in plugin exports**: Every shadow came out opaque.
- **Spec reuse (`--spec`)**: Reusing a saved spec needed a token. `-i` was ignored when the spec existed; it now downloads only the preview.
- **Design token dictionary**: `--tokens` and `--include-tokens` ignored the default mode and printed aliases as black. A token without variable access was remembered forever, even after it was fixed.
- **Figma plugin**: Text layers whose font Figma only reports by text segment are now read that way, instead of losing the font family.
- **Spec inspector**: Borders extracted through the REST API were missing from its output.
- **Installer**: Installing onto a clone of this repository deleted the skill source. It is now refused, copies are staged before they replace anything, and a failed install exits 1.
- **Figma fetcher (all three copies)**: A connection cut mid-response exited 0 with no output. A rate limit on the variables request, or a failed image download, no longer discards the node tree or an existing preview. `--force -i` refreshes the preview in every skill, and `--force` no longer overwrites files that are not specs.
- **ES module projects**: Skills installed inside a project whose `package.json` has `"type": "module"`, such as any Vite app, failed with `require is not defined`. Each `scripts/` folder now declares itself CommonJS.
- **Workspace CLI installer (`install-cli.mjs`)**: Workspaces no longer remove each other's command from the shell configuration file.

### Security
- **Workspace templates (`generate-meta-repo`)**: The Docker Compose example publishes ports only on `127.0.0.1`, because its database password is public. The CI workflow has read-only permissions.
- **Figma fetcher**: The Figma token is no longer sent to another host on a redirect, and redirects from HTTPS to HTTP are refused.
- **npm package**: `pack:check` runs before every publish and fails when an untracked file, such as a local `.env`, would be published.

---

## [1.6.2] - 2026-12-21

### Changed
- **Installer Menu Simplification (`bin/cli.js`)**: Replaced the duplicated per-skill `if/else` chains with a single `skillsFor(value)` lookup, so a new single-skill menu entry no longer needs selection code.
- **Installer Agent Default (`bin/cli.js`)**: Moved "All detected agents" to the first option of the agent prompt, so pressing `[Enter]` now installs to every detected agent. Covered by a new CLI test.
- **Installer Menu Label**: Renamed preset 2 to "Figma SDD suite (figma-extractor + figma-to-spec + figma-node-builder)" so the menu no longer appears to list `figma-extractor` twice.

---

## [1.6.1] - 2026-11-21

### Changed
- **Progressive Disclosure & Modular Blueprint (`generate-meta-repo`)**: Split the monolithic 68.6 kB `meta-repo-architecture-guide.md` into three phase-scoped 1-level references (`blueprint.md`, `entry-files.md`, and on-demand `reference.md`), trimmed `SKILL.md` from 12.2 kB to 8.3 kB with explicit routing and `## Resolving <skill-dir>` (including Cursor `.cursor/skills/generate-meta-repo`), and extracted the 4 zero-dependency Node.js scripts and CI workflow into `templates/` so agents copy them verbatim instead of transcribing them from context.
- **Cross-Platform Template Copier (`generate-meta-repo/scripts/copy_templates.js`)**: Added a zero-dependency Node.js helper (`--force`, `--no-ci`, `--dry-run`, `--help`) that copies `templates/scripts/*.mjs` and `templates/meta-repo.yml` identically on macOS, Linux, and Windows while skipping existing files by default to protect customized scripts in Evolution Mode.
- **Unit Tests, Parity Linter & Evals**: Added `generate-meta-repo/scripts/test_copy_templates.js` (6 tests wired into `npm test`), added `copy_templates.js` CLI flag parity checks in `test/test_skills.js`, expanded `test/test_cli.js` preset 7 assertions, and updated `evals/generate-meta-repo.json` (adding `gmr-04-companion-iac-parent-folder`).

### Fixed
- **Manifest Nested-Repo & Companion Validation (`templates/scripts/check-manifest.mjs`)**: Added mechanical validation rejecting nested Git repository paths, invalid non-relative paths, and dangling `companion`/`companionOf` references.
- **Template & Documentation Polish**: Made `templates/scripts/run.mjs` derive its usage example dynamically from `repos.json`, prevented leading blank lines when `templates/scripts/install-cli.mjs` creates a new shell rc file, added explicit stack-adaptation guardrails to `entry-files.md` (`typescript.tsdk`, formatters, extensions), and fixed `make check` → `make check-manifest` in `generate-meta-repo/README.md`.

---

## [1.6.0] - 2026-11-20

### Added
- **First-Class OpenAI Codex Support (`bin/cli.js`)**: Added `codex` (and `--agent codex-cli` alias) to the interactive agent picker, `--agent all`, `--help`, and `getAgentConfigs()` with `$CODEX_HOME/skills` (default `~/.codex/skills`) for global installs, `.agents/skills` for workspace-local installs, and automatic local/global installation detection.
- **Claude Code & OpenCode Config-Dir Overrides and Aliases**: Added `$CLAUDE_CONFIG_DIR` support (default `~/.claude`) with `--agent claude-code` alias, and `$OPENCODE_CONFIG_DIR` support (falling back to `$XDG_CONFIG_HOME/opencode`, default `~/.config/opencode`) with `--agent opencode-cli` alias, plus workspace-local `.claude` and `.opencode` detection.
- **Expanded Installer E2E Test Coverage (`test/test_cli.js`)**: Added end-to-end CLI tests covering local and custom-env global installs for OpenAI Codex (`CODEX_HOME`), Claude Code (`CLAUDE_CONFIG_DIR`), and OpenCode (`OPENCODE_CONFIG_DIR` and `XDG_CONFIG_HOME` fallback), bringing the CLI suite to 19/19 tests.

### Changed
- **Documentation & Package Metadata**: Updated `package.json` description and keywords (`codex`), `README.md` Supported Agents badge, Quick Install examples, Manual Installation Guide paths table, and skill READMEs (`evals/README.md`, `figma-extractor/README.md`, `figma-extractor/figma-plugin/README.md`, `generate-meta-repo/README.md`) to reflect Codex, Claude Code, and OpenCode paths and env overrides.

---

## [1.5.0] - 2026-11-20

### Added
- **`figma-to-spec` Skill**: New Spec-Driven Development (SDD) skill that turns a Figma URL or an extracted `.specs/<name>.json` AST into a structured Markdown UI handoff and implementation specification (`.specs/<name>-ui.spec.md`, fallback `.specs/ui.spec.md`) covering layout hierarchy, copy inventory, component instances, design tokens, assets, and optional host codebase mapping with gap analysis — without writing application code.
- **Zero-Dependency Offline Spec Analyzer (`figma-to-spec/scripts/analyze_spec.js`)**: Deterministic Node.js analyzer supporting `--markdown`, `--json`, `--output`, `--max-depth`, and `--no-tree` flags, UTF-8/UTF-16LE BOM decoding, shorthand `.specs/` path resolution, and companion `.png` detection, backed by `test_analyze_spec.js`.
- **Installer & SDD Suite Integration**: Added `figma-to-spec` to the interactive CLI (`bin/cli.js`) as Preset 5 (`--skill figma-to-spec`) and expanded the SDD Suite (`--skill sdd`, Preset 2) to install `figma-extractor`, `figma-to-spec`, and `figma-node-builder` together.
- **Evaluation Rubrics for `figma-to-spec`**: Added `evals/figma-to-spec.json` and updated `evals/figma-to-code.json` and `evals/README.md` to test spec generation and trigger disambiguation across Figma skills.
- **Companion IaC / Deploy Repositories Pattern (`generate-meta-repo`)**: Added Section 4.6 (*Parent Grouping Folder Pattern*) in `generate-meta-repo/meta-repo-architecture-guide.md` and integrated it into `generate-meta-repo/SKILL.md` for pairing sibling `*-iac` / `*-deploy` / `*-infra` repos inside neutral parent folders with `bootstrap-iac` and `.code-workspace` `git.autoRepositoryDetection: "subFolders"`.

### Changed
- **Figma Skill Disambiguation & Docs**: Updated `README.md`, `AGENTS.md`, `figma-extractor/SKILL.md`, `figma-node-builder/SKILL.md`, and `figma-to-code/SKILL.md` to clearly distinguish raw JSON extraction (`figma-extractor`), Markdown UI spec generation (`figma-to-spec`), offline UI implementation (`figma-node-builder`), and one-shot code generation (`figma-to-code`).
- **Expanded `generate-meta-repo` Workflow & Guardrails**: Added explicit Node.js `>= 18` requirement, tighter Phase 1–6 operational steps, zero-drift validation against `repos.json`, and an Architectural Guardrails summary in `generate-meta-repo/SKILL.md`.
- **Updated npm Tarball Size Budget**: Adjusted documented lean npm package ceiling from `< 100 kB` to `< 150 kB` in `AGENTS.md` and `CLAUDE.md` to accommodate the expanded 5-skill suite.

### Fixed
- **CLI Binary Collision (`npx skills`)**: Renamed the `package.json` `bin` entry from `skills` to `pedroab0-skills` (with unit test coverage in `test/test_cli.js`) to avoid shadowing the global `npx skills` CLI.

---

## [1.4.1] - 2026-11-09

### Fixed
- **Figma Community Submission Compliance**: Renamed companion desktop plugin from *Figma Node JSON Extractor* to *Node JSON Extractor* across plugin manifest (`manifest.json`), UI (`ui.html`), backend (`code.js`), and all documentation to comply with Figma trademark and brand naming policies for community approvals.

---

## [1.4.0] - 2026-11-03

### Added
- **`generate-meta-repo` Skill**: New Architecture & Workspace Engineering skill that scaffolds a Manifest-based Multi-root Workspace (Meta-Repo) with `repos.json`, zero-dependency Node.js orchestration scripts (`bootstrap.mjs`, `run.mjs`, `install-cli.mjs`, `check-manifest.mjs`), `Makefile`, Docker Compose dev stack, `.code-workspace`, and layered AI governance (`AGENTS.md`, `CLAUDE.md`).
- **Comprehensive Meta-Repo Architecture Guide**: Added deep blueprint reference `generate-meta-repo/meta-repo-architecture-guide.md` covering the 7 core workspace guidelines, execution modes, and Day-2 evolution workflows.
- **Installer Integration (Preset 6)**: Added `generate-meta-repo` to interactive installer `bin/cli.js` (`npx @pedroab0/skills`) and non-interactive flags (`--skill generate-meta-repo`).
- **Evaluation Rubric for Meta-Repo**: Added `evals/generate-meta-repo.json` covering greenfield polyglot scaffolding, migration of existing local clones, and incremental workspace evolution.
- **Enforced Evaluation Rubric Linter**: Updated `test/test_skills.js` to ensure every skill in `SKILL_DIRS` has an evaluation rubric with at least 3 scenarios.

### Changed
- **General-Purpose Agent Skills Positioning**: Re-scoped repository catalog and documentation from a Figma-only presentation to an open-source suite of Agent Skills spanning multiple software engineering domains (Architecture & Workspaces, Design & Spec-Driven Development, and Community Roadmap).
- **Categorized Catalog & Workflows**: Restructured `README.md` with domain categorization, multi-domain Mermaid workflows, and a streamlined manual installation matrix across Claude Code, Antigravity, OpenCode, Kiro, and Cursor.
- **Layered Agent Governance (`AGENTS.md`)**: Reorganized agent guidelines into universal skill standards (zero runtime external dependencies, progressive disclosure, token budget) and domain-specific rules (Figma/SDD vs Meta-Repo/Architecture).
- **Package Metadata**: Expanded `package.json` keywords to include `agent-skills`, `ai-skills`, `meta-repo`, and `developer-tools`.

---

## [1.3.0] - 2026-10-25

### Added
- **Anthropic Agent Skills Alignment**: Conformed all skills (`figma-extractor`, `figma-node-builder`, `figma-to-code`) to the official Anthropic Agent Skills standard (`best-practices`).
- **Progressive Disclosure (`REFERENCE.md`)**: Extracted detailed CLI flag tables, OS token configurations, proxy setups, and AST JSON schemas into dedicated `REFERENCE.md` files (`figma-extractor/REFERENCE.md` and `figma-to-code/REFERENCE.md`).
- **Interactive Workflow Checklists**: Added copyable Markdown checklists (`Extraction Progress`, `Implementation Progress`, `Build Progress`) for agents to track multi-step execution.
- **Continuous Skills Linter (`test/test_skills.js`)**: Integrated automated linting into `npm test` verifying frontmatter standards, token budgets (<500 lines), relative link integrity, and 100% flag parity between executable `--help` and documentation.
- **Agent Evaluation Suite (`evals/`)**: Added 9 data-driven evaluation rubrics across Haiku, Sonnet, and Opus testing models.
- **Bounded Validation Feedback Loops**: Added Phase 4 protocol in builders to execute project `typecheck`/`lint` without installing extra packages.
- **Cursor Rule Link Rewriter**: Automatically rewrites relative markdown links in `.cursor/rules/*.mdc` to `](../skills/<skill>/<file>.md)`.

### Changed
- **Token Budget Optimization**: Reduced prompt body lines in `SKILL.md` by over 50% across the suite (from 526 lines to 260 lines total).
- **Frontmatter Descriptions**: Rewritten in 3rd person singular with distinct triggers, eliminating ambiguity between spec ingestion (`figma-extractor`) and direct one-shot generation (`figma-to-code`).
- **Cursor Rule Mode**: Generated `.cursor/rules/*.mdc` rules now use `alwaysApply: false` (Agent Requested mode) instead of eager `globs: *`, saving thousands of context tokens per query.
- **Frontmatter Parser**: Robust parser `parseFrontmatterField` in `bin/cli.js` supporting single quotes (`''`), double quotes, and plain strings without truncation.

---

## [1.2.0] - 2026-10-25

### Added
- **Intelligent Vector Subtree Collapsing**: Prunes SVG subtrees, vector graphics, logos, and illustration groups into single `VECTOR` leaf nodes with `isSvg: true`, cutting payload sizes by ~85%.
- **Icon Instance Pruning**: Prunes internal vector stroke children from icon instances while retaining component metadata, variant properties, and inherited colors.
- **Masked Image Group Collapsing**: Collapses photo mask layers into single image fill nodes.
- **Typography & Font Fallbacks**: Handled `figma.mixed` typography ranges with automatic `(0, 1)` range lookups, numeric `fontWeight`, and pixel conversion for `PERCENT` line-heights.
- **Unit Test Suite**: Full test suite with 108 tests covering AST pruning, plugin sandbox execution, circuit breakers, and cross-agent CLI installer.

### Fixed
- **Figma Plugin Clipboard Permissions**: Fixed copy button failing in Figma Desktop sandboxed null-origin iframes via synchronous `copyUsingExecCommand` fallback.
- **Figma Dynamic-Page Compatibility**: Resolved instance master components via `getMainComponentAsync()`.

### Changed
- **Package Slimming (-98.8%)**: Excluded local `demo/` apps, test suites, and heavy marketing assets from npm distribution tarball (reduced from 5.2 MB to ~73 kB).

---

## [1.1.0] - 2026-10-25

### Added
- **Windows PowerShell Support**: Added detection and parsing of UTF-16LE Windows PowerShell profile files (`$PROFILE`) and `[Environment]::SetEnvironmentVariable`.
- **Kiro IDE & CLI Compatibility**: Added first-class installation support for Kiro via `.kiro/skills` and `$KIRO_HOME/skills`.
- **Figma Desktop Plugin Release**: Initial release of the *Node JSON Extractor* desktop plugin for zero-API exports.

---

## [1.0.1] - 2026-10-12

### Fixed
- Rate limit handling and CLI path resolution across nested workspaces.

---

## [1.0.0] - 2026-10-06

### Added
- Initial public release of `@pedroab0/skills` suite: `figma-extractor`, `figma-node-builder`, `figma-to-code`, and interactive installer CLI.
