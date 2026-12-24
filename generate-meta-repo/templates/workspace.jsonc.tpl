{
  "folders": [
{{folders}}
    // repos:start (generated from repos.json; add your own folders above this line)
{{repos}}
    // repos:end
  ],
  "settings": {
    // ─── Editor ─────────────────────────────────────────────
    "editor.tabSize": 2,
    "editor.formatOnSave": true,
    "editor.minimap.enabled": false,
    "editor.bracketPairColorization.enabled": true,

    // ─── Files and Watchers (critical in meta-repos) ────────
    "files.eol": "\n",
    "files.trimTrailingWhitespace": true,
    "files.insertFinalNewline": true,
    "files.exclude": {
      "**/.git": true,
      "**/node_modules": true,
      "**/.next": true,
      "**/.turbo": true,
      "**/coverage": true
    },
    "files.watcherExclude": {
      "**/node_modules/**": true,
      "**/dist/**": true,
      "**/build/**": true,
      "**/.next/**": true,
      "**/coverage/**": true,
      "**/.turbo/**": true,
      "**/.cache/**": true,
      "**/.git/objects/**": true
    },

    // ─── Global Search ──────────────────────────────────────
    "search.exclude": {
      "**/node_modules": true,
      "**/dist": true,
      "**/build": true,
      "**/coverage": true,
      "**/.next": true,
      "**/pnpm-lock.yaml": true,
      "**/package-lock.json": true,
      "**/yarn.lock": true,
      "**/go.sum": true,
      "**/*.min.js": true,
      "**/*.min.css": true
    },
    "search.useIgnoreFiles": true,

    // ─── Language Server (TypeScript) ───────────────────────
    "typescript.tsserver.maxTsServerMemory": 4096,
    "typescript.preferences.importModuleSpecifier": "non-relative",
    "typescript.updateImportsOnFileMove.enabled": "always"{{settings}}
  },
  "extensions": {
    "recommendations": []
  }
}
