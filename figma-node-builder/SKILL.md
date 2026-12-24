---
name: figma-node-builder
description: 'Builds production-ready UI components from previously extracted Figma spec files (.specs/*.json) and optional preview images (.specs/*.png), reusing the host project components, design tokens, and icon library. Works offline with no Figma API calls. Use when the user asks to implement, build, or code a component or screen from an existing .specs file, or approves implementation after a figma-extractor run.'
---

# Figma Node Builder (SDD Implementation Layer)

Builds UI code from an extracted **spec** (`.specs/<name>.json`, the pruned Figma node tree with resolved tokens and component props) and its optional preview image (`.specs/<name>.png`). Works entirely offline: no Figma API calls or tokens.

Requires Node.js >= 22 for the inspector script (zero dependencies, no `npm install`).

## Workflow

Copy this checklist and track your progress:

```
Implementation Progress:
- [ ] Phase 1: Discover the host project (stack, UI primitives, tokens, icons)
- [ ] Phase 2: Inspect the spec and map it to the codebase
- [ ] Phase 3: Build the component following the build rules
- [ ] Phase 4: Validate and fix
```

### Phase 1: Discover the host project

Before writing code, ground the implementation in the existing project:

1. **Framework and styling**: check `package.json` for React, Vue, Svelte, Angular, Next.js, Tailwind CSS, styled-components, or plain CSS.
2. **UI primitives**: inspect `components/ui/`, `src/components/`, or design system libraries (shadcn/ui, Radix, MUI) for reusable components (`Button`, `Input`, `Card`, `Badge`).
3. **Design tokens**: inspect `tailwind.config.*`, `theme.css`, or `globals.css` for color, spacing, and radius scales.
4. **Icons**: check `package.json` for icon packages (`lucide-react`, `@heroicons/react`, `phosphor-react`) and local icon folders (`components/icons/`, `src/assets/`, `public/`).

### Phase 2: Inspect the spec and map it to the codebase

Print the spec as a compact tree (resolve `<skill-dir>` as described below; `--help` / `-h` shows the usage):

```bash
node "<skill-dir>/scripts/inspect_spec.js" .specs/<name>.json
```

The tree holds every text, size, color and component of the spec, so **do not open the JSON as well**. [Reading the tree](#reading-the-tree) explains the notation. If it starts with a `WARNING`, act on it. Then:

- **Component instances**: match each `<Name>` against existing codebase components and note its props.
- **Design tokens**: map each `token` (`colors/brand/primary`, `spacing/md`, `radii/lg`) to the project CSS variables or Tailwind classes.
- **Gaps**: list sub-components and tokens that do not exist yet and must be created.

If a companion Markdown spec (`.specs/<name>-ui.spec.md` or `.specs/ui.spec.md` from `figma-to-spec`) also exists, read it for functional notes, copy context, and previously identified codebase gaps.

### Phase 3: Build the component

Follow the [Build rules](#build-rules), adapting syntax to the stack detected in Phase 1.

### Phase 4: Validate and fix

1. Run the project's existing checks: `typecheck` or `lint` scripts from `package.json`, or `npx tsc --noEmit` when TypeScript is already installed. Never install new dependencies to do this.
2. If checks fail in the files you created or changed, fix them and run the checks again. Repeat until they pass.
3. Report pre-existing failures in other files instead of fixing them.
4. If `.specs/<name>.png` exists, compare it visually with the result. If it does not exist, rely strictly on the metrics in the spec.

## Build rules

1. **Reuse existing components (no div soup)**: when an `INSTANCE` matches an existing component, import and render it with the spec props. Never rebuild existing primitives from raw elements.
   ```tsx
   // Correct
   <Button variant="primary" size="large" hasIcon>Confirm Order</Button>
   // Forbidden
   <div className="flex bg-blue-500 rounded p-2 text-white">Confirm Order</div>
   ```
2. **Layout**: follow [Reading the tree](#reading-the-tree). Prefer the design token when a value has one. The frame is a single viewport: cap the container with a `max-width`, and let columns and rows stack or wrap so nothing overflows at 390px.
3. **Colors and typography**: never guess values. Use the design token when present, otherwise the exact hex color. Map font size, weight, and line height to existing typography tokens or classes.
4. **Icons and vectors** (`VECTOR` layers or icon instances, whose name may be in the props): normalize the name by stripping `icon/`, `ic_`, `ico-` (`icon/search` → `search`), then resolve in order:
   1. Local assets or components in `components/icons/`, `src/assets/`, or `public/` only (no repo-wide searches).
   2. The icon library installed in `package.json` (e.g. `import { Search } from 'lucide-react'`).
   3. For what is still missing and has `svg` in the tree, ask the user **once**, listing all of it, whether to save the SVGs in the project's icon or asset folder. Never open an SVG or the file it becomes: the output has the import and the color. If yes:
      ```bash
      node "<skill-dir>/scripts/save_svgs.js" .specs/<name>.json "logo=src/components/icons/Logo.tsx" "<svg>=<file>"
      ```
   4. Without a yes, or without `svg`: an accessible placeholder with a `TODO: Missing icon 'search'` comment. If nobody can answer now, build with the TODOs and end with the question. Never invent raw SVG `<path d="...">` coordinates.
5. **Image fills** (`fill IMAGE`): apply only the spec styling (size, radius, `IMAGE:FILL` → `object-cover`, `IMAGE:FIT` → `object-contain`). Never fetch or invent image URLs:
   ```tsx
   {/* TODO: Add image source for 'User Avatar' (48x48) */}
   <img src="" alt="User Avatar" className="w-12 h-12 rounded-full object-cover" />
   ```

## Reading the tree

| In the tree | Meaning in code |
| :--- | :--- |
| `<Button> 153x50` + `{"size":"Large"}` | Component instance, its size and its props. |
| `row` / `col`, `gap 8`, `pad 20 32 20 32` | Flex direction, gap, padding (top right bottom left). |
| `justify`, `items` | `justify-*`, `items-*`. |
| `w-fill` (or `grow`, `stretch`), `h-hug` | Fills the parent, or follows its content. Do not hardcode that dimension. |
| `no-layout`, then `@160,40` on its children | Offsets (x,y) inside that parent. Work out margins and gaps from offsets and sizes, and keep normal flow. Position absolutely only backgrounds and layers marked `absolute` or `on top`. |
| `fill`, `stroke 1 INSIDE #00B37E`, `r 6`, `fx` | Background or text color (gradients are ready CSS), border, radius, shadow or blur. Four numbers go top, right, bottom, left. |
| `Roboto 16/26 700` | Family, size/line-height, weight. `font?`: the family is unknown, so use the project's. |
| `parts "I accept " + "the terms" ... 700` | Text with mixed styles: each part, with its style when it differs. |
| `texts "Total" "R$ 10"` | Copy inside a collapsed instance. |
| `colors/brand/primary=#1877F2` | Design token or Figma style, and its value. |
| `= same as above, differs: ...` | Repeated item: every text in order, each followed by what changed. Build it from a data array. |
| `svg logo` | Vector that can be saved as an SVG (rule 4). |

## Resolving `<skill-dir>`

Substitute `<skill-dir>` with the directory where this skill is installed, keeping the double quotes around the script path (Windows/macOS/Linux):

- **Standard skills (`SKILL.md`)**: the parent directory of this `SKILL.md` file.
- **Cursor rule (`.cursor/rules/figma-node-builder.mdc`)**: the sibling `.cursor/skills/figma-node-builder` directory.
