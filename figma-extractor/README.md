# Figma Extractor

<p align="center">
  <a href="https://www.figma.com/community/plugin/1691244420692136789/node-json-extractor"><img src="https://img.shields.io/badge/Figma_Community-Plugin-000000?style=flat&logo=figma&logoColor=white" alt="Figma Community Plugin" /></a>
  <a href="https://www.npmjs.com/package/@pedroab0/skills"><img src="https://img.shields.io/npm/v/@pedroab0/skills.svg?label=@pedroab0/skills" alt="npm package" /></a>
  <a href="../LICENSE"><img src="https://img.shields.io/badge/License-MIT-blue.svg" alt="License: MIT" /></a>
</p>

A lightweight, zero-dependency Node.js CLI tool and agent skill that extracts design node metadata, component hierarchies, design tokens, and rendered preview images from Figma via the Figma REST API into `./.specs/`.

This skill serves as the **Specification Ingestion Layer** in a **Spec-Driven Development (SDD)** workflow.

---

## Compared With the Figma MCP Server

Both give an agent the design of one frame. The official MCP server answers with React and Tailwind code to adapt. This skill saves a neutral spec inside your project, and `figma-to-code` builds from it in the style your project already has.

| | Official Figma MCP server | Figma Extractor skill |
| :--- | :--- | :--- |
| **What the agent reads** | React and Tailwind code by default, with icons and images as links that expire. | A spec file with layout, texts and styles, tied to no framework. |
| **Design system** | Raw values in the code, plus a list of the styles the design uses. | The name of the variable or style next to the value, on each layer. |
| **Components** | A React component for each Figma component. Code Connect maps them to yours, on paid plans. | Instances become a name and props, and the agent looks for a match in your project. |
| **Preview image** | Comes in the same response. | Optional, saved next to the spec. |
| **Quota** | Depends on plan and seat. View and Collab seats get up to 20 reads a month. | None with the plugin. One API call per design from a link, then the saved file is reused. |
| **Setup** | Sign in to Figma's hosted server, or run the local one in the Figma desktop app. | The plugin needs no token. Links need a Figma access token. |

We built the same dashboard three times each way with Claude Sonnet, and every run came out right. These are the medians for the whole task:

| | Tokens | Cost |
| :--- | :--- | :--- |
| Official Figma MCP server | 242k | $0.205 |
| `figma-to-code` with the plugin's file | 139k | $0.177 |
| `figma-to-code` with a link | 126k | $0.153 |

It is one screen, measured in December 2026 with a recorded response of the MCP server, so expect other numbers in your project. What the MCP server returns and its limits come from [Figma's documentation](https://developers.figma.com/docs/figma-mcp-server/).

---

## When to Use the Figma MCP Server

The MCP server is the better choice when:
- You need to **write** to Figma (create layers, resolve comments).
- Your components are already mapped with Code Connect.
- Your AI environment blocks command-line tools.
- Your organization requires signing in from the browser instead of access tokens, and you cannot use the plugin.

---

## How It Works in SDD

The extraction happens in a simple 5-step pipeline:

1. **Authentication & Link Parsing**  
   Reads your Figma access token and automatically parses any Figma link (file, frame, or specific component).

2. **Design Token Collection**  
   Queries Figma's local variables first to build a clean dictionary of your design tokens (colors, spacing scale, border radii, and typography).

3. **Targeted Retrieval**  
   Fetches only the specific frame or component from the Figma API instead of downloading the entire canvas.

4. **Smart Cleanup & Pruning**  
   - **Removes noise**: Discards vector bezier paths, render matrices, and prototyping data.
   - **Preserves layout**: Keeps flex direction, alignment, gap, padding, dimensions, and typography.
   - **Maps tokens**: Pairs raw values with their corresponding design token names.
   - **Simplifies components**: Replaces complex internal sub-layers with a clean component name and ready-to-use props.

5. **Specification Delivery (`.specs/`)**  
   Saves the compact JSON specification (`.specs/<name>.json`) and optional rendered PNG preview (`.specs/<name>.png`).

---

## How to Use the Skill

### 1. Prerequisites: Create & Set Your Figma Token

#### How to Create the Token:
1. In Figma, click your profile avatar and select **Settings**.
2. Select the **Security** tab and scroll to **Personal access tokens**.
3. Click **Generate new token**, enter a description (e.g., `ai-extractor`), and ensure read access is enabled (`File content: Read`, `Variables: Read`).
4. Copy the generated token (starts with `figd_`).

#### How to Set the Token in Terminal:
Choose one of the following terminal commands:

- **Add to your project `.env` file (Recommended)**:
  ```bash
  echo 'FIGMA_ACCESS_TOKEN="figd_your_token_here"' >> .env
  ```
- **Set for current terminal session only**:
  ```bash
  export FIGMA_ACCESS_TOKEN="figd_your_token_here"
  ```
- **Persist globally on macOS / Linux (`~/.zshrc`)**:
  ```bash
  echo 'export FIGMA_ACCESS_TOKEN="figd_your_token_here"' >> ~/.zshrc && source ~/.zshrc
  ```
- **Persist globally on Windows (PowerShell)**:
  ```powershell
  [Environment]::SetEnvironmentVariable("FIGMA_ACCESS_TOKEN", "figd_your_token_here", "User")
  # Or inside your PowerShell profile ($PROFILE):
  # $env:FIGMA_ACCESS_TOKEN="figd_your_token_here"
  ```

*(Optional: If behind a corporate proxy with self-signed SSL certificates, run `echo 'FIGMA_IGNORE_SSL=true' >> .env`).*

### 2. Invoking via AI Coding Agent (Planning / Spec Phase)

In an SDD workflow, prompt the agent during the planning phase:
> *"Extract the design specification for this Figma frame into `.specs/`: `<FigmaURL>`"*

The agent runs `fetch_figma.js`, generates the `.specs/` artifacts, and reports the extracted tokens and components without modifying any application code.

### 3. Manual Command Formats

You can also run the script directly from your terminal:

```bash
# Recommended: Atomic extraction (writes ./.specs/card.json - 1 Tier 1 call)
node figma-extractor/scripts/fetch_figma.js "<FigmaURL>" --spec card

# Optional: With companion preview image (writes .json & .png - 2 Tier 1 calls)
node figma-extractor/scripts/fetch_figma.js "<FigmaURL>" --spec card -i

# Atomic extraction with shallow instances (collapses component internals into props)
node figma-extractor/scripts/fetch_figma.js "<FigmaURL>" --spec card --shallow-instances

# Extract only design tokens dictionary into ./.specs/tokens.json
node figma-extractor/scripts/fetch_figma.js "<FigmaURL>" --tokens --spec tokens
```

---

## Available Flags

| Flag | Shorthand | Description |
| :--- | :--- | :--- |
| `--spec <name>` | | **Atomic SDD mode**: Saves `./.specs/<name>.json` (add `-i` to also download preview PNG). |
| `--image`, `--download-image` | `-i` | Download and save rendered preview image from Figma (Tier 1 call; optional). |
| `--image-path <path>` | `-o <path>` | Custom destination path for saved preview image (e.g., `./.specs/card.png`). |
| `--force`, `--fresh` | `-f` | Ignore existing local spec/preview and re-fetch freshly from Figma. |
| `--tokens`, `--variables` | | Export only the file's design token dictionary (colors, spacing, radii). |
| `--shallow-instances` | | Collapse internal layers of component instances into clean props. |
| `--include-tokens` | | Bundle complete design tokens dictionary alongside the node tree. |
| `--include-ids` | | Retain Figma internal node IDs in the returned output. |
| `--pretty` | | Format output with readable 2-space indentation (default is compact single-line JSON). |
| `--raw` | | Return full unpruned Figma API response without filtering. |
| `--depth <number>` | | Limit node tree traversal depth (e.g., `--depth 2` for top-level layout only). |
| `--scale <1\|2\|3\|4>` | | Multiplier for rendered image resolution (default: `2`). |
| `--format <png\|svg\|jpg\|pdf>` | | Image format for downloaded preview (default: `png`). |
| `--no-variables` | | Skip querying local variables to speed up extraction. |
| `--help` | `-h` | Display command usage and available flags. |

---

## Zero-API Companion: Node JSON Extractor (Figma Plugin)

<p align="center">
  <img src="./figma-plugin/assets/icon.png" alt="Node JSON Extractor" width="200" />
</p>

For developers who prefer exporting specifications directly from Figma Desktop without configuring API access tokens or consuming REST API quotas:

* **Published Figma Plugin (Recommended)**: Install [**Node JSON Extractor** on Figma Community](https://www.figma.com/community/plugin/1691244420692136789/node-json-extractor) directly, or search for it under Figma Plugins.
* **Manual Local Installation (Local / Offline Backup)**: In Figma Desktop, go to **Plugins** $\rightarrow$ **Development** $\rightarrow$ **Import plugin from manifest...** and select `manifest.json` from your installed skills directory (`~` corresponds to `%USERPROFILE%` on Windows):
  * **Claude Code**: `~/.claude/skills/figma-extractor/figma-plugin/manifest.json`
  * **Cursor**: `.cursor/skills/figma-extractor/figma-plugin/manifest.json` (or `~/.cursor/skills/...`)
  * **OpenCode**: `~/.config/opencode/skills/figma-extractor/figma-plugin/manifest.json`
  * **Google Antigravity**: `~/.gemini/config/skills/figma-extractor/figma-plugin/manifest.json`
  * **Kiro**: `~/.kiro/skills/figma-extractor/figma-plugin/manifest.json`
  * **OpenAI Codex**: `~/.codex/skills/figma-extractor/figma-plugin/manifest.json` (or `.agents/skills/...`)
  * **Cloned Git Repo**: `<repo-root>/figma-extractor/figma-plugin/manifest.json`
* **Export Options**: Select any frame or component, then click:
  * **📋 Copy Node JSON**: Copies the clean AST specification to your clipboard.
  * **💾 .json**: Downloads `<name>.json`.
  * **🖼 .png**: Downloads `<name>.png` (2x preview).
  * **📦 Both (.zip)**: Downloads `<name>.specs.zip` containing both files.

---

## Available Resources

The skill includes the following resources:

- **Agent Instruction Guide (`SKILL.md`)**: The core skill definition read by AI agents containing workflow triggers and operational boundaries (spec ingestion only).
- **Core Extraction Script (`scripts/fetch_figma.js`)**: The standalone, zero-dependency Node.js script that interfaces with the Figma REST API, resolves tokens, prunes the AST, and downloads preview images.
- **Unit Test Suite (`scripts/test_fetch_figma.js`)**: Automated unit tests verifying environment/profile parsing, URL parsing, token formatting, component prop cleaning, rate-limit gates, and node pruning without requiring network access.
- **Companion Figma Plugin (`figma-plugin/`)**: Zero-API desktop exporter for extracting AST and previews directly inside Figma Desktop.
- **Reference Documentation (`README.md`)**: This guide explaining architecture, comparison, and operational flags.

---

## The SDD Specification Contract (`.specs/`)

`figma-extractor` strictly separates **Specification** from **Implementation**:
* **`.specs/<name>.json`**: The structural AST specification containing bounds, layout directions, paddings, gaps, resolved token names, and component variant props.
* **`.specs/<name>.png`**: The visual raster reference rendered directly by Figma (optional).

This contract is subsequently consumed during the implementation phase by human developers or the [`figma-to-code`](../figma-to-code) skill.
