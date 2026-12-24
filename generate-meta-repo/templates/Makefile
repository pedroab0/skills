# === {{name}} ===
SHELL         := /bin/bash
.DEFAULT_GOAL := help
COMPOSE       := docker compose -f docker-compose.dev.yml

# Single source of truth: paths derived from repos.json (optional filter CATEGORY=<name>)
REPO_PATHS = $$(node -p "require('./repos.json').repos.filter(r => !'$(CATEGORY)' || r.category === '$(CATEGORY)').map(r => r.path).join(' ')")

# Iterates only over cloned repositories. Set rc=1 when a repository fails, so make fails too.
# Usage: @$(FOR_EACH) <command using $$p> || { echo "✗ $$p"; rc=1; }; $(END_EACH)
FOR_EACH = paths=$(REPO_PATHS) || exit 1; rc=0; for p in $$paths; do [ -e "$$p/.git" ] || continue; \
	git -C "$$p" rev-parse --git-dir >/dev/null || { echo "✗ $$p"; rc=1; continue; };
END_EACH = done; exit $$rc

.PHONY: help bootstrap bootstrap-frontend bootstrap-product bootstrap-iac bootstrap-legacy bootstrap-all \
        bootstrap-https install setup-cli remove-cli check-manifest run dev-infra dev-logs \
        dev-down dev-down-v pull status branches checkout sync-main exec

help: ## List all available commands
	@grep -E '^[a-zA-Z_-]+:.*?## .*$$' $(MAKEFILE_LIST) | sort | \
		awk 'BEGIN {FS = ":.*?## "}; {printf "  \033[36m%-20s\033[0m %s\n", $$1, $$2}'

# ── Setup ─────────────────────────────────────────────────
bootstrap: ## Clone/update active repositories (excludes legacy). Extra flags: ARGS="--dry-run"
	@node scripts/bootstrap.mjs $(ARGS)

bootstrap-frontend: ## Clone only frontend repositories
	@node scripts/bootstrap.mjs --category=frontend $(ARGS)

bootstrap-product: ## Clone a single product: make bootstrap-product PRODUCT=checkout
	@test -n "$(PRODUCT)" || { echo "Specify PRODUCT=<name>"; exit 1; }
	@node scripts/bootstrap.mjs --product=$(PRODUCT) $(ARGS)

bootstrap-iac: ## Clone only infrastructure repositories (category iac)
	@node scripts/bootstrap.mjs --category=iac $(ARGS)

bootstrap-legacy: ## Clone only legacy repositories
	@node scripts/bootstrap.mjs --legacy $(ARGS)

bootstrap-all: ## Clone the entire ecosystem (including legacy)
	@node scripts/bootstrap.mjs --all $(ARGS)

bootstrap-https: ## Same as bootstrap, using HTTPS
	@node scripts/bootstrap.mjs --https $(ARGS)

install: ## Install dependencies in each cloned repository (detected by lockfile)
	@$(FOR_EACH) \
		found=; step() { found=1; echo "── $$p ($$1)"; (cd "$$p" && "$$@") || { echo "✗ $$p"; rc=1; }; }; \
		if   [ -f "$$p/pnpm-lock.yaml" ]; then step pnpm install --frozen-lockfile; \
		elif [ -f "$$p/package-lock.json" ]; then step npm ci; \
		elif [ -f "$$p/yarn.lock" ] && [ -f "$$p/.yarnrc.yml" ]; then step yarn install --immutable; \
		elif [ -f "$$p/yarn.lock" ]; then step yarn install --frozen-lockfile; \
		elif [ -f "$$p/bun.lock" ] || [ -f "$$p/bun.lockb" ]; then step bun install --frozen-lockfile; fi; \
		[ ! -f "$$p/uv.lock" ] || step uv sync; \
		[ ! -f "$$p/poetry.lock" ] || step poetry install; \
		[ ! -f "$$p/go.mod" ] || step go mod download; \
		[ ! -f "$$p/Cargo.lock" ] || step cargo fetch; \
		[ ! -f "$$p/composer.lock" ] || step composer install; \
		[ ! -f "$$p/Gemfile.lock" ] || step bundle install; \
		[ -n "$$found" ] || echo "· $$p (no lockfile, skipped)"; \
	$(END_EACH)

setup-cli: ## Install the global workspace CLI into your shell (zsh/bash/fish)
	@node scripts/install-cli.mjs --name={{alias}}

remove-cli: ## Remove the global workspace CLI from your shell
	@node scripts/install-cli.mjs --uninstall

check-manifest: ## Validate repos.json and the files that repeat it
	@node scripts/check-manifest.mjs

# ── Services ──────────────────────────────────────────────
run: ## List services or start selected ones: make run S="{{example}}"
	@node scripts/run.mjs $(S)

dev-infra: ## Start the infrastructure in the background (every service without a profile)
	@$(COMPOSE) up -d --wait

dev-logs: ## Follow logs across all containers
	@$(COMPOSE) logs -f

dev-down: ## Stop all containers (preserves volumes)
	@$(COMPOSE) --profile full down

dev-down-v: ## Stop all containers and remove volumes (clean slate)
	@$(COMPOSE) --profile full down -v

# ── Batch Git ─────────────────────────────────────────────
pull: ## git pull --rebase --autostash across all repositories
	@$(FOR_EACH) \
		git -C "$$p" rev-parse --verify --quiet '@{upstream}' >/dev/null 2>&1 || { echo "· $$p (no upstream branch, skipped)"; continue; }; \
		echo "── $$p"; \
		{ git -C "$$p" pull --rebase --autostash --quiet && [ -z "$$(git -C "$$p" ls-files -u)" ]; } || \
			{ echo "✗ $$p (see: git -C $$p status; autostashed changes stay in git stash list)"; rc=1; }; \
	$(END_EACH)

status: ## Short git status across all repositories
	@$(FOR_EACH) \
		changes=$$(git -C "$$p" status --short) || { echo "✗ $$p"; rc=1; continue; }; branch=$$(git -C "$$p" branch --show-current); \
		if [ -n "$$changes" ]; then echo "── $$p ($$branch)"; echo "$$changes"; else echo "── $$p ($$branch) ✓"; fi; \
	$(END_EACH)

branches: ## Show active branch for each repository
	@printf "%-30s %s\n" "REPOSITORY" "BRANCH"
	@$(FOR_EACH) printf "%-30s %s\n" "$$p" "$$(git -C "$$p" branch --show-current)"; $(END_EACH)

checkout: ## Switch branch where it exists: make checkout BRANCH=feat/SPEC-042
	@test -n "$(BRANCH)" || { echo "Specify BRANCH=<name>"; exit 1; }
	@$(FOR_EACH) \
		if git -C "$$p" rev-parse --verify --quiet "$(BRANCH)" >/dev/null || \
		   git -C "$$p" rev-parse --verify --quiet "origin/$(BRANCH)" >/dev/null; then \
			git -C "$$p" checkout --quiet "$(BRANCH)" && echo "✓ $$p" || { echo "✗ $$p"; rc=1; }; \
		else echo "· $$p (branch not found)"; fi; \
	$(END_EACH)

sync-main: ## Update each repository's default branch without leaving the current branch
	@$(FOR_EACH) \
		git -C "$$p" remote get-url origin >/dev/null 2>&1 || { echo "· $$p (no remote, skipped)"; continue; }; \
		def=$$(git -C "$$p" symbolic-ref --quiet --short refs/remotes/origin/HEAD 2>/dev/null); \
		def=$${def#origin/}; def=$${def:-main}; \
		if [ "$$(git -C "$$p" branch --show-current)" = "$$def" ]; then \
			git -C "$$p" pull --ff-only --quiet; \
		else \
			git -C "$$p" fetch --quiet origin "$$def:$$def"; \
		fi && echo "✓ $$p ($$def)" || { echo "✗ $$p ($$def)"; rc=1; }; \
	$(END_EACH)

exec: ## Run a command in each repository: make exec CMD="git log -1 --oneline" [CATEGORY=backend]
	@test -n '$(CMD)' || { echo 'Specify CMD="<command>"'; exit 1; }
	@$(FOR_EACH) echo "── $$p"; (cd "$$p" && $(CMD)) || { echo "✗ $$p"; rc=1; }; $(END_EACH)
