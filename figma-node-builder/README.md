# Figma Node Builder

An AI coding agent skill that synthesizes extracted Figma Node specifications (`.specs/*.json`) and rendered preview images (`.specs/*.png`) into production-grade, grounded UI components.

This skill serves as the **Implementation Layer (Step 2)** in a **Spec-Driven Development (SDD)** workflow.

---

## Why Spec-Driven UI Building?

In traditional AI coding, developers often ask an LLM to build a component with only a screenshot or a raw Figma URL. The model guesses paddings, hallucinates arbitrary hex codes, builds nested `<div>` soup, and recreates components that already exist in your codebase.

**`figma-node-builder` fixes this by grounding the AI in a formal specification contract**:

| Traditional Vibe Coding | Spec-Driven with `figma-node-builder` |
| :--- | :--- |
| Guesses random spacing (`padding: 23px`) | Uses exact resolved tokens (`spacing/md` $\rightarrow$ `p-4`) |
| Guesses arbitrary hex codes (`#1f2937`) | Maps to semantic tokens (`colors/brand/primary`) or CSS variables |
| Re-invents existing buttons as raw `<div>`s | Inspects your codebase and renders `<Button variant="outline" />` |
| Requires Figma API access & credentials | **100% offline**: runs directly on local `.specs/` files |
| No automated visual verification | Compares rendered DOM against `.specs/<name>.png` |

---

## How It Fits into SDD

```mermaid
flowchart LR
    A["Figma Design"] -->|1. figma-extractor| B["Specification Contract<br/>.specs/card.json + .png"]
    B -->|Review & Approval| C["Plan / Gap Analysis"]
    C -->|2. figma-node-builder| D["Production Component<br/>(React, Vue, Tailwind)"]
```

1. **Step 1 (Ingest)**: Design specifications are extracted into `./.specs/card.json` (and optional companion `./.specs/card.png`) using either [`figma-extractor`](../figma-extractor) (CLI / API) or the [Node JSON Extractor](https://www.figma.com/community/plugin/1691244420692136789/node-json-extractor) Figma plugin.
2. **Review**: The human developer or architect reviews the tokens, components, and layout bounds.
3. **Step 2 (Build)**: **`figma-node-builder`** is invoked to build the component in your project.

---

## The 4-Phase Protocol

When invoked, the agent systematically executes four phases:

### Phase 1: Codebase Discovery
* Scans `package.json` to detect your framework (React, Vue, Svelte, Next.js, HTML/CSS) and installed icon libraries (e.g. `lucide-react`, `@heroicons/react`).
* Scans `components/` or `src/components/` for existing design system primitives (`Button`, `Input`, `Card`, `Badge`) and local icon directories (`components/icons/`, `src/assets/`, `public/`).
* Inspects `tailwind.config.js` or CSS variables to discover configured design tokens.

### Phase 2: Gap Analysis & Token Mapping
* Analyzes the `.specs/<name>.json` AST.
* Pairs Figma component instances (`INSTANCE`) to your codebase components and maps their variant props.
* Maps Figma design tokens (`spacing/md`, `colors/brand/primary`) to your project's styling system.
* Identifies any missing primitives that need to be scaffolded.

### Phase 3: Grounded Code Synthesis
* Translates Auto-layout (`HORIZONTAL`, `VERTICAL`) directly into Flexbox (`flex-row`, `flex-col`, `gap`).
* Replaces component instances with direct component imports (no `<div>` soup).
* Applies semantic design tokens instead of hardcoded numbers.
* Resolves icons and vectors through targeted local assets (`assets/`, `public/`, `components/`) or installed packages, eliminating hallucinated raw SVG paths.
* Applies exact styling (dimensions, radius, object-cover) to image layers without attempting to resolve image files, leaving clean `<img>` tags with `TODO` markers.

### Phase 4: Visual Cross-Check
* Inspects the companion `.specs/<name>.png` visual reference.
* Cross-checks margins, alignments, typography scales, and responsive wrapping.

---

## How to Use the Skill

Simply prompt your AI coding assistant (Claude Code, Kiro, Cursor, OpenCode, Codex, or Antigravity):

```text
"Build the component from .specs/transaction-card.json using .specs/transaction-card.png as visual reference"
```

Or in an automated SDD flow after running `figma-extractor`:
```text
"Spec extracted to .specs/card.json. Proceed with implementation using figma-node-builder."
```

---

## Supported Stacks

Because `figma-node-builder` inspects your project dynamically during Phase 1, it works across any modern frontend stack:
* **Frameworks**: React, Next.js, Vue, Nuxt, Svelte, SvelteKit, Astro, Solid, plain HTML/CSS.
* **Styling**: Tailwind CSS, CSS Modules, Styled Components, Emotion, Vanilla CSS.
* **Component Libraries**: shadcn/ui, Radix UI, Headless UI, Material UI, Chakra UI, or completely custom design systems.

---

## Spec Inspector CLI

`figma-node-builder` includes a zero-dependency inspector that prints a spec as a compact tree: one line per layer, in visual order, with every text, size, color, and component. Repeated items only list what changes. It is about 6 times smaller than the JSON, so the agent never has to load the spec itself.

```bash
node figma-node-builder/scripts/inspect_spec.js .specs/card.json
# (or with shorthand name)
node figma-node-builder/scripts/inspect_spec.js card
```

Specs exported before layer positions were added still work, with a warning: layers without auto-layout are then listed in paint order. Export them again to get the visual order.

---

## Saving Missing Icons and Logos

The skill looks for each icon in your project first: local folders, then the installed icon library. For whatever is missing it asks once whether to save the SVGs, and leaves a `TODO` if you decline. The SVGs come from the `.zip` of the Figma plugin, so this uses no API quota:

```bash
node figma-node-builder/scripts/save_svgs.js .specs/card.json "logo=src/components/icons/Logo.tsx"
```

* The file extension picks the format: `.tsx`, `.jsx`, `.vue`, `.svelte`, `.astro` or `.svg`.
* An SVG painted with a single color uses `currentColor`, so hover states and themes work. Logos with several colors keep them.
* Existing files are never overwritten, and the agent never reads the SVG content.
