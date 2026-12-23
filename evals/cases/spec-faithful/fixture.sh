#!/usr/bin/env bash
# The case folder name selects the workspace in fixtures/workspace.js.
exec node "$(dirname "$0")/../../fixtures/workspace.js" "$(basename "$(cd "$(dirname "$0")" && pwd)")"
