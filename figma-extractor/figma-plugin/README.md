<p align="center">
  <img src="./assets/icon.png" alt="Node JSON Extractor Icon" width="256" />
</p>

# Node JSON Extractor

<p align="center">
  <a href="https://www.figma.com/community/plugin/1691244420692136789/node-json-extractor"><img src="https://img.shields.io/badge/Figma_Community-Node_JSON_Extractor-000000?style=flat&logo=figma&logoColor=white" alt="Figma Community Plugin" /></a>
  <a href="https://www.npmjs.com/package/@pedroab0/skills"><img src="https://img.shields.io/npm/v/@pedroab0/skills.svg?label=@pedroab0/skills" alt="npm package" /></a>
  <a href="../../LICENSE"><img src="https://img.shields.io/badge/License-MIT-blue.svg" alt="License: MIT" /></a>
</p>

Inspect, copy, and export compact, design-system-aware Node JSON and high-resolution companion preview images directly from **Figma Desktop** for AI coding assistants (Claude Code, Kiro, Cursor, OpenCode, Codex, Antigravity) and frontend engineering.

---

## Key Features

* **Design-System Aware**: Resolves layout flexbox rules (`layoutMode`, `padding`, `gap`), dimensions, colors, gradients, corner radii, and component variants into clean props, with the names of the Figma variables and styles they use.
* **Token-Optimized AST**: Strips vector paths, render masks, and matrix transforms, reducing payload size by up to 85% compared to raw Figma document trees.
* **Companion Preview**: Automatically renders high-resolution PNG reference images alongside the JSON contract.
* **Fast Local Handoff**: Runs locally inside your Figma client using the official Figma Plugin API (`figma.currentPage.selection`) with zero API credentials required.

---

## Installation in Figma

### Option A: Install from Figma Community (Recommended)
Install directly from the Figma Community:
👉 [**Install Node JSON Extractor on Figma Community**](https://www.figma.com/community/plugin/1691244420692136789/node-json-extractor)

1. Open the [plugin page on Figma Community](https://www.figma.com/community/plugin/1691244420692136789/node-json-extractor) or search for **Node JSON Extractor** in Figma Plugins.
2. Click **Open in...** or **Save** to add it to your Figma account.

### Option B: Manual Installation (Local / Offline Backup)
To install the plugin directly from your local skills folder or repository:
1. Open the **Figma Desktop app**.
2. In the top-left menu, navigate to:
   $$\text{Plugins} \longrightarrow \text{Development} \longrightarrow \text{Import plugin from manifest...}$$
3. Select `manifest.json` from your machine based on your setup (`~` corresponds to `%USERPROFILE%` on Windows):
   * **Installed via `npx @pedroab0/skills` (Global)**:
     * **Claude Code**: `~/.claude/skills/figma-extractor/figma-plugin/manifest.json`
     * **Cursor**: `~/.cursor/skills/figma-extractor/figma-plugin/manifest.json`
     * **OpenCode**: `~/.config/opencode/skills/figma-extractor/figma-plugin/manifest.json`
     * **Google Antigravity**: `~/.gemini/config/skills/figma-extractor/figma-plugin/manifest.json`
     * **Kiro**: `~/.kiro/skills/figma-extractor/figma-plugin/manifest.json`
     * **OpenAI Codex**: `~/.codex/skills/figma-extractor/figma-plugin/manifest.json`
   * **Installed in local workspace (`--local`)**:
     * `.claude/skills/figma-extractor/figma-plugin/manifest.json`
     * `.cursor/skills/figma-extractor/figma-plugin/manifest.json`
     * `.opencode/skills/figma-extractor/figma-plugin/manifest.json`
     * `.gemini/skills/figma-extractor/figma-plugin/manifest.json`
     * `.kiro/skills/figma-extractor/figma-plugin/manifest.json`
     * `.agents/skills/figma-extractor/figma-plugin/manifest.json`
   * **Cloned Git repository**:
     * `<repo-root>/figma-extractor/figma-plugin/manifest.json`
4. The plugin is now permanently loaded under **Plugins** $\rightarrow$ **Development**.

---

## How to Extract Node JSON

1. **Select any frame or component** on your canvas (e.g., Transaction Card, Navbar, Modal).
2. Right-click the element $\rightarrow$ **Plugins** $\rightarrow$ **Node JSON Extractor** (or press `⌥ ⌘ P` on macOS / `Ctrl + Alt + P` on Windows to re-run).
3. In the plugin popup, choose your export format:
   * **📋 Copy Node JSON**: Copies the clean AST specification directly to your clipboard (ready to paste into chat).
   * **💾 .json**: Downloads `<name>.json` containing layout, dimensions, tokens, and props.
   * **🖼 .png**: Downloads the high-resolution 2x visual preview image.
   * **🔷 .svg (N)**: Downloads `<name>.svgs.zip` with a `<name>.svgs/` folder: the SVG of each of the N icons and vectors in the selection. With it, the agent can offer to save a missing logo without using the Figma API.
   * **📦 All (.zip)**: Downloads `<name>.specs.zip` with all of the above. The button lists what goes in, e.g. `JSON + PNG + 7 SVGs`.
4. Place the downloaded files (extract the `.zip` files) into your project's `./.specs/` folder:
   ```text
   my-app/
   └── .specs/
       ├── card.json
       ├── card.png
       └── card.svgs/
   ```

---

## How to Tell Your Agent to Build the UI

Once the specification is in `./.specs/`, simply instruct your agent in Claude Code, Kiro, Cursor, OpenCode, Codex, or Antigravity:

```text
Build the component from .specs/card.json
```

The agent will activate **`figma-node-builder`** and synthesize the component directly from the local specification contract without needing access to the Figma REST API.
