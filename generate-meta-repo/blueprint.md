# Meta-Repo Blueprint

> What you write by hand, `repos.json` and `docker-compose.dev.yml`, and how the script turns them into the rest.

## Contents

1. [Manifest (`repos.json`)](#1-manifest-reposjson)
2. [Docker Compose (`docker-compose.dev.yml`)](#2-docker-compose-docker-composedevyml)
3. [Infrastructure repositories next to an application](#3-infrastructure-repositories-next-to-an-application)
4. [The script (`copy_templates.js`)](#4-the-script-copy_templatesjs)

---

## 1. Manifest (`repos.json`)

```json
{
  "version": 1,
  "name": "acme-workspace",
  "alias": "acme",
  "repos": [
    {
      "name": "web-portal",
      "path": "apps/web-portal",
      "remote": "git@github.com:acme/web-portal.git",
      "category": "frontend",
      "stack": "Next.js",
      "role": "Customer web portal",
      "product": "checkout",
      "port": 3000,
      "run": "host",
      "dev": "pnpm dev",
      "checks": { "lint": "pnpm biome check .", "typecheck": "pnpm tsc --noEmit", "test": "pnpm test" }
    },
    {
      "name": "billing-api",
      "path": "services/billing",
      "remote": "git@github.com:acme/billing-api.git",
      "category": "backend",
      "stack": "Go",
      "role": "Invoicing and payments",
      "product": "billing",
      "port": 4002,
      "run": "docker",
      "checks": { "lint": "go vet ./...", "test": "go test ./..." }
    }
  ]
}
```

**Workspace**: `name` is the title of the README. `alias` is the shell command and the name of the editor file (`acme.code-workspace`).

**Each repository**:

| Field | Rule |
| :--- | :--- |
| `name`, `path`, `category` | Required. `name` is unique, lowercase with hyphens. `path` is unique, with no spaces, such as `apps/<repo>`, `services/<repo>`, `libs/<repo>` or `legacy/<repo>`. Never change the `path` of a repository that is already there: its clones would be left behind. |
| `category` | `frontend`, `backend`, `library`, `iac` or `legacy`. `legacy` stays out of the default `make bootstrap` and of the editor. |
| `remote` | SSH or HTTPS URL without a user or token, or `null` for a repository that is only local. |
| `stack`, `role` | Text for people and agents: `Next.js`, `Customer web portal`. |
| `run`, `port` | `"docker"` or `"host"`. Every `run` needs a unique `port`. |
| `dev` | Command of a `host` service. The default is `pnpm dev`, so set it for npm, yarn and others. |
| `product` | Only if the user has product lines: groups repositories for `make bootstrap-product PRODUCT=<name>`. |
| `branch` | Used only for the first clone. The default is the remote's own. |
| `ref` | Tag or commit. Every `make bootstrap` moves the clone to it, or reports a failure if that would discard work. |
| `checks` | Commands that exist in the repository, for agents to run before they finish. |

---

## 2. Docker Compose (`docker-compose.dev.yml`)

Infrastructure has a `healthcheck` and **no** `profiles`: `make dev-infra` starts everything without a profile. A repository with `run: "docker"` is a service with exactly its `name`, its port, and `profiles` (its `product`, if any, and `full`):

```yaml
services:
  postgres:
    image: postgres:16-alpine
    environment:
      POSTGRES_USER: dev_user
      POSTGRES_PASSWORD: dev_password # local development credential only
    ports: ["127.0.0.1:5432:5432"]
    volumes: ["postgres_data:/var/lib/postgresql/data"]
    healthcheck:
      test: ["CMD-SHELL", "pg_isready -U dev_user"]
      interval: 5s
      retries: 10

  billing-api:
    build:
      context: ./services/billing
      dockerfile: Dockerfile
    env_file:
      - path: ./services/billing/.env
        required: false # needs Docker Compose 2.24+
    ports: ["127.0.0.1:4002:4002"]
    volumes: ["./services/billing:/app"] # Node.js: also "/app/node_modules", to keep the container's own
    depends_on:
      postgres: { condition: service_healthy }
    profiles: ["billing", "full"]

volumes:
  postgres_data:
```

Point `dockerfile` at the file the repository really has. If it has none, tell the user: the service cannot start without one.

---

## 3. Infrastructure repositories next to an application

When an application has its own repository for Terraform, Helm or GitOps (`*-iac`, `*-deploy`, `*-infra`), never clone one inside the other. Put both inside a plain folder that has no `.git`:

```text
apps/frontend/
├── frontend/         # application (category "frontend")
└── frontend-iac/     # infrastructure (category "iac", "companionOf": "frontend")
```

Give both the same `product`, so that `make bootstrap-product` clones them together. `make bootstrap-iac` clones only the infrastructure. With `companionOf`, the editor file shows the pair as one folder.

---

## 4. The script (`copy_templates.js`)

```bash
node "<skill-dir>/scripts/copy_templates.js" "<workspace>"
```

- `--force`, `-f`: replace existing `scripts/*.mjs` and the CI workflow with the current version. It never touches the other files.
- `--no-ci`: skip `.github/workflows/meta-repo.yml`.
- `--dry-run`: show what would happen without writing.
- `--help`, `-h`: show usage.

The `Makefile` it writes has these targets, all of them listed by `make help`: `bootstrap` (and `-frontend`, `-product`, `-iac`, `-legacy`, `-all`, `-https`), `install`, `setup-cli`, `remove-cli`, `check-manifest`, `run`, `dev-infra`, `dev-logs`, `dev-down`, `dev-down-v`, `pull`, `status`, `branches`, `checkout`, `sync-main` and `exec`. `install` finds the package manager by lockfile, so it needs no changes for a new language. Add a target only when the user asks for one, indented with a TAB.
