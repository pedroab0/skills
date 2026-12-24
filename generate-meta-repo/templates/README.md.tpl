# {{name}}

Multi-root workspace. This repository orchestrates the projects below, the local Docker
infrastructure and the rules shared by people and AI agents. It holds no application code.

## Quickstart

```bash
# 1. Clone this repository and enter it, then clone the active projects (excludes legacy)
make bootstrap
#    Or only a part: make bootstrap-frontend, make bootstrap-product PRODUCT={{product}}
#    Or everything, including legacy: make bootstrap-all

# 2. Install dependencies
make install

# 3. (Recommended) Add the '{{alias}}' command to your shell: '{{alias}} status' works from any folder
make setup-cli

# 4. Open the multi-root editor file, not the root folder: git ignores the projects there,
#    so the editor would hide them from search
code {{editor}}
```

## Local Development

```bash
make dev-infra                           # Start the infrastructure in the background
make run                                 # List services and ports (BUILD=1 rebuilds the images)
make run S="{{example}}"
make dev-down                            # Stop all containers (preserves data)
```

## Repositories and Ports

<!-- repos:start (generated from repos.json; run the skill's script again to refresh) -->
{{repos}}
<!-- repos:end -->

`make check-manifest` fails when a port is missing here. Folders shared by all projects:

{{dirs}}

## Daily Commands

| Command | Description |
| :--- | :--- |
| `make help` | List all available commands |
| `make pull` | Rebase the current branch of every repository on its upstream |
| `make status` | Show git status across all repositories |
| `make branches` | Show active branch for each repository |
| `make checkout BRANCH=<name>` | Switch branch in every repository that has it |
| `make dev-down-v` | Stop all containers and remove volumes (clean slate) |
