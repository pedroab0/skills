# Figma To Code

An AI coding agent skill that turns a Figma design into UI code for your project, with your components, your design tokens and your icons.

It includes the former `figma-node-builder` skill: one set of instructions, whichever way the design arrives.

---

## Two Ways to Give It a Design

| | Spec file in `.specs/` | Figma link |
| :--- | :--- | :--- |
| **Comes from** | The [Node JSON Extractor](https://www.figma.com/community/plugin/1691244420692136789/node-json-extractor) Figma plugin, or [`figma-extractor`](../figma-extractor) | The Figma REST API |
| **Figma token** | Not needed | Needed |
| **API quota** | None | 1 Tier 1 call per frame |
| **Best for** | Starter plans, reviewing the design before coding, working offline | Going from a link to code in one step |

```text
"Build the screen from .specs/checkout.json"
"Build this: https://www.figma.com/design/<fileKey>/App?node-id=10-20"
```

The skill settles where the design comes from before it writes any code:

- **A link to a frame that already has a spec in `.specs/`** uses that spec, with no API call. Say that the design changed to fetch it again.
- **A link to a whole file** is refused, and the agent asks for a link to one frame.
- **No design at all** uses the only spec in `.specs/`. With several, or none, the agent asks.

---

## What It Does

```mermaid
flowchart LR
    A[".specs/card.json"] --> C["read_design.js<br/>compact tree"]
    B["Figma link"] --> C
    C --> D["Discover the project"] --> E["Build"] --> F["Typecheck / lint"]
```

1. **Read the design** as a compact tree: one line per layer, in visual order, with every text, size, color and component. It is about 6 times smaller than the JSON.
2. **Discover the project**: framework, styling, UI primitives, design tokens and icon library.
3. **Build**, following the rules that keep the result yours:
   - Component instances become imports of your existing components, not rebuilt `<div>`s.
   - Token names (`colors/brand/primary`) map to your own theme, however your project exposes it.
   - The other screen widths follow the breakpoints, containers and units your project already uses.
   - Image layers get exact styling and a `TODO`, never an invented URL.
4. **Validate** with the checks your project already has, without installing anything.

It works with React, Next.js, Vue, Nuxt, Svelte, Astro, Angular and plain HTML/CSS, and with any styling or component library, because it reads your project first.

---

## Missing Icons and Logos

The skill looks for each icon in your project first: local folders, then the installed icon library. For whatever is missing it asks once whether to save the SVGs, and leaves a `TODO` if you decline.

- From a spec file, the SVGs come from the plugin's `.zip` and use no quota. From a link, all of them take one API call.
- The file extension picks the format: `.tsx`, `.jsx`, `.vue`, `.svelte`, `.astro` or `.svg`.
- An SVG painted with a single color uses `currentColor`, so hover states and themes work. Logos with several colors keep them.
- Existing files are never overwritten, and the agent never reads the SVG content.

---

## Figma Token (Links Only)

1. In Figma, open **Settings → Security → Personal access tokens** and generate a token with `File content: Read` and `Variables: Read`.
2. Add it to your project's `.env` (keep that file out of Git):
   ```env
   FIGMA_ACCESS_TOKEN=figd_your_token_here
   ```

Other ways to set it, corporate proxies and rate limits: [REFERENCE.md](REFERENCE.md).

---

## Running the Scripts Yourself

```bash
# Print a design as a compact tree
node figma-to-code/scripts/read_design.js .specs/card.json
node figma-to-code/scripts/read_design.js card
node figma-to-code/scripts/read_design.js "<FigmaURL>"

# Save SVGs as components, using the names after "svg" in the tree
node figma-to-code/scripts/save_svgs.js .specs/card.json "logo=src/components/icons/Logo.tsx"
```

`fetch_figma.js` is the API client behind links. It can also print the pruned JSON, only the design tokens, or download a preview image; its flags are in [REFERENCE.md](REFERENCE.md).

Specs exported before layer positions were added still work, with a warning: layers without auto-layout are then listed in paint order. Export them again to get the visual order.

---

## Compared With a Figma MCP Server

This skill reads one frame, drops what code does not need, and runs without a background server. Use an MCP server when you need to **write** to Figma, when your environment blocks command-line tools, or when your organization requires OAuth instead of access tokens.
