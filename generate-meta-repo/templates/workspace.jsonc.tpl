{
  "folders": [
{{folders}}
    // repos:start (generated from repos.json; add your own folders above this line)
{{repos}}
    // repos:end
  ],
  "settings": {
    // Generated folders of every repository, kept out of file watching and search. Style settings belong to each repository.
    "files.watcherExclude": {
      "**/.git/objects/**": true,
      "**/node_modules/**": true,
      "**/.venv/**": true,
      "**/__pycache__/**": true,
      "**/target/**": true,
      "**/dist/**": true,
      "**/build/**": true,
      "**/coverage/**": true,
      "**/.cache/**": true,
      "**/.next/**": true,
      "**/.turbo/**": true
    },
    "search.exclude": {
      "**/node_modules": true,
      "**/.venv": true,
      "**/dist": true,
      "**/build": true,
      "**/coverage": true,
      "**/.next": true,
      "**/*.lock": true,
      "**/pnpm-lock.yaml": true,
      "**/package-lock.json": true,
      "**/go.sum": true
    },
    "search.useIgnoreFiles": true{{settings}}
  },
  "extensions": {
    "recommendations": []
  }
}
