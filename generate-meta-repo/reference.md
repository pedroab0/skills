# Meta-Repo Reference (On-Demand)

> Read only when asked: whether a meta-repo fits, cross-repo patterns, a subrepo `AGENTS.md`, the editor file, optional commands, Windows, and alternative tools.

## Contents

1. [When to Adopt](#1-when-to-adopt-decision-criteria)
2. [Subproject Autonomy](#2-subproject-autonomy-zero-lock-in)
3. [Cross-Repo Patterns](#3-cross-repo-patterns)
4. [Subrepo `AGENTS.md` and Editor File](#4-subrepo-agentsmd-and-editor-file)
5. [Optional Commands](#5-optional-commands)
6. [Windows Compatibility](#6-windows-compatibility)
7. [Alternatives to Custom Scripts](#7-alternatives-to-custom-scripts)

---

## 1. When to Adopt (Decision Criteria)

Evaluate before implementing:

| Decision Question | Adopt Meta-Repo? | Notes |
| :--- | :---: | :--- |
| Do teams use heterogeneous technologies (Node, Go, Python, C#, PHP)? | **Yes** | Traditional monorepos struggle to integrate disparate build toolchains. |
| Do services have independent deploy lifecycles and ownership? | **Yes** | Each repository preserves its own CI/CD and permissions. |
| Do you need a reproducible development environment with a few commands? | **Yes** | The pattern eliminates onboarding friction. |
| Dozens of existing repositories cannot be merged (history, compliance, permissions)? | **Yes** | The meta-repo organizes them without migrating Git history. |
| Are all services TypeScript/JavaScript sharing dense code daily? | **No** | A pure monorepo is usually a better fit. |
| Are atomic cross-repo changes (a single commit touching multiple services) frequent and non-negotiable? | **No** | Consider a monorepo; a meta-repo relies on the Expand/Contract pattern (Section 3). |

---

## 2. Subproject Autonomy (Zero Lock-in)

> [!IMPORTANT]
> **The Meta-Repo is additive, never restrictive.** It adds a convenience layer for orchestration, governance, and integrated development, but **never strips away any property of a standalone repository**.

* **Every subproject works outside the meta-repo**: `git clone`, installing dependencies, and running the service must work in isolation without depending on the workspace folder layout.
* **Relative imports across repository boundaries are forbidden** (e.g., `import "../../libs/shared"`). Shared code is distributed via versioned packages or generated contracts (Section 3).
* **Optional IDE focus**: developers working on a single repository can open just that folder (`code apps/web-portal`) without loading the entire workspace.
* **Commits always happen at the subproject root**: a subproject's Git history never receives files from the meta-repo, and vice versa.

---

## 3. Cross-Repo Patterns

### 3.1. Cross-Repo Changes (Expand/Contract Pattern)
Because there are no atomic commits spanning multiple repositories simultaneously, direct breaking changes to API contracts or database schemas are forbidden:

1. **Phase 1 (Expand)**: The producer service adds new fields or routes while maintaining full backward compatibility. Deployed to production in isolation.
2. **Phase 2 (Migrate)**: Consumer services are gradually updated to use the new version.
3. **Phase 3 (Contract)**: Obsolete code or fields are removed from the producer in a later cycle.

> [!TIP]
> **Branch Naming by Specification ID**: For features spanning multiple repositories, use the same branch name across all of them (e.g., `feat/SPEC-042-billing-overhaul`). That way, `make checkout BRANCH=...` switches the entire ecosystem at once, and CI automations can automatically link sibling branches.

### 3.2. Typed Contracts and Compile-Time Validation
* Publish contracts from a language-neutral specification (**OpenAPI**, **Protobuf/gRPC**, or **GraphQL**) and generate typed clients for each consumer stack (e.g., TypeScript types, Go structs).
* Shared libraries (e.g., `libs/shared`) are distributed as **versioned packages** in a registry, never via relative file paths.
* Result: contract breakages are caught during the consumer's static typecheck/compilation (`tsc`, `go build`) before deployment.

### 3.3. Reproducibility (Version Pinning)
Set `ref` on each repository to freeze the workspace at a known state, for example to reproduce a bug of release `v2.3`. `make snapshot` (Section 5) can record the current commits.

---

## 4. Subrepo `AGENTS.md` and Editor File

The root `AGENTS.md` holds the global rules. Each repository may have its own, and the one closest to the edited file wins. Take the commands from the repository itself:

````markdown
# AGENTS.md — checkout-api

> Inherits global rules from `../../AGENTS.md`. Only local commands and exceptions are listed here.

## Verification Commands
| Step | Command |
| :--- | :--- |
| lint | `uv run ruff check .` |
| typecheck | `uv run mypy .` |
| test | `uv run pytest` |

## Local Architecture
- FastAPI + SQLAlchemy. Migrations live in `migrations/` (additive only).

## Exceptions to Global Rules
- `src/generated/**` is auto-generated: do not edit by hand; exempt from line limits.
````

In the `*.code-workspace` file:

- The generated settings only keep generated folders out of search and file watching. Style settings (indentation, format on save) belong to each repository.
- Only with several TypeScript repositories: `typescript.tsdk` makes every folder use one version (`libs/shared/node_modules/typescript/lib`), and `typescript.tsserver.maxTsServerMemory` can go to `4096` or more.
- Set a formatter per language, and `extensions.recommendations`, only for tools the repositories already use.
- Never exclude `docs/` or `specs/` from search, and avoid broad exclusions such as `**/bin`: Go projects keep source code there.

---

## 5. Optional Commands

The generated `Makefile` does not have these. They are ideas to build when the user asks for one, adapted to the repositories:

**Advanced Git**

- `make branch-new NAME=<name>`: Creates the same branch across participating repositories.
- `make prune-branches`: Runs `git remote prune origin` and deletes merged local branches.
- `make stash` / `make stash-pop`: Batch `git stash` / `git stash pop` across dirty repos.
- `make dirty`: Lists only repositories with uncommitted changes or unpushed commits.
- `make snapshot`: Writes current commit SHAs of all repos into `repos.lock.json`.

**Quality and Testing**

- `make check`: Runs manifest `checks` (`lint`/`typecheck`/`test`) on dirty repos only.
- `make test-e2e`: Starts required infrastructure and runs cross-service integration suites.

**Databases**

- `make db-migrate`: Runs pending migrations across services in dependency order.
- `make db-seed`: Populates local databases with consistent relational synthetic data.
- `make db-reset`: Recreates local databases, reapplies migrations, and runs seeds.

**Configuration and Secrets**

- `make env-check`: Compares each `.env` against `.env.example` and flags missing keys.
- `make env-sync`: Pulls authorized dev env vars from a secret manager (Doppler, Infisical, Vault).

**Shared Packages**

- `make link-local PKG=... TARGET=...`: Links a shared package into a consumer with the link command of its package manager.
- `make unlink-local`: Removes local links and restores official package versions.

**Diagnostics and Cleanup**

- `make doctor`: Checks minimum tool versions (Node, Docker, Git, each package manager in use), RAM, registry access.
- `make ports`: Checks whether manifest ports are free or in use on the host.
- `make clean`: Removes build artifacts (`dist/`, `.next/`, `.turbo/`) without removing deps/volumes.
- `make purge`: Deep clean: removes `node_modules`, orphan volumes, caches, unused images.

---

## 6. Windows Compatibility

`make`, `bash`, symlinks, and utilities such as `lsof` are not natively available on Windows.

* **Recommended: WSL2.** Clone the meta-repo **inside the WSL filesystem** (e.g., `~/dev`, not `/mnt/c/...`) for full I/O performance and script compatibility. VS Code connects seamlessly via the *WSL* extension.
* **Alternative (Native PowerShell)**: install `make` (e.g., `winget install GnuWin32.Make` or via Scoop/Chocolatey) and add the CLI function manually to `$PROFILE`:
  ```powershell
  function acme { make --no-print-directory -C "C:\dev\acme-workspace" @args }
  ```
  In this mode, Makefile targets that rely on `bash` loops require Git Bash configured as `SHELL`. The Node scripts (`bootstrap`, `run`, `check-manifest`) run natively on Windows.

---

## 7. Alternatives to Custom Scripts

The bundled scripts are intentionally simple and zero-dependency. For larger setups, consider:

| Tool | Approach | When to consider |
| :--- | :--- | :--- |
| **git submodule** | Commit pointers versioned in the parent repo | When strict SHA pinning in parent history is required and the team is comfortable with submodule workflows. |
| **Google `repo`** | XML manifest with pinning and parallel sync | Ecosystems with hundreds of repositories (e.g., AOSP). |
| **`meta`** (npm) | `.meta` file + plugins (`meta git pull`, `meta exec`) | Node.js teams looking for an off-the-shelf CLI. |
| **`mani`** | YAML manifest with tags and custom tasks | Running tasks filtered by tags/projects without writing custom scripts. |
| **`gita`** | Python CLI for batch status and git commands | Lightweight status overview across many repositories. |
| **Nx / Turborepo** | Monorepo with dependency graph and build caching | When Section 1's decision criteria point toward a monorepo. |

> [!TIP]
> The `repos.json` manifest remains valuable even if you adopt one of these tools: it stays the single source of truth for ports, categories, verification commands, and config generation.
